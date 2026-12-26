"""Claude, asked as Gemini is (gemini.py): it takes the conversation in Gemini's
form and gives its reply in pieces of that form, so the rest need not know which
of them writes. Only the credits set aside for it are spent: `is_affordable`.
https://platform.claude.com/docs/en/api/messages"""

import json
import logging
import time
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import timedelta
from decimal import Decimal
from functools import cache

import anthropic
import httpx2
from django.conf import settings
from django.db.models import F, Sum
from django.utils import timezone

from world.models import AskUsage

from . import tools

logger = logging.getLogger(__name__)

# Dollars for a million tokens: read, read from the cache, written.
# https://platform.claude.com/docs/en/about-claude/pricing
PRICES = {
    "claude-opus-5-6": (4, 0.20, 20),
    "claude-sonnet-5-6": (2, 0.10, 10),
    "claude-haiku-5-5": (0.10, 0.01, 0.50),
}
# To keep something for five minutes costs this much more than to read it
CACHE_WRITE = 1.25
# Thinking counts as well
MAX_TOKENS = 16000
# What a reply that was broken off is taken to have come to, as how much was
# written of it is only told at its end
TOKENS_WHEN_BROKEN_OFF = 4000
# The credits may be renewed on any day of the month: no such month has more
# than the budget if no 31 days have
BUDGET_DAYS = 31
# Dollars left unspent, for the replies under way when it is looked at
MARGIN = 1


@dataclass
class Bill:
    """What one reply costs, in dollars; 0 until it has begun"""
    dollars: float = 0

    def of(self, model, usage, is_whole):
        read, cached, written = PRICES[model]
        output = usage.output_tokens
        self.dollars = (
            read * usage.input_tokens
            + read * CACHE_WRITE * (usage.cache_creation_input_tokens or 0)
            + cached * (usage.cache_read_input_tokens or 0)
            + written * (output if is_whole else max(output, TOKENS_WHEN_BROKEN_OFF))) / 1e6


def is_affordable() -> bool:
    """Whether Claude is set up and has credits left"""
    if not settings.CLAUDE_API_KEY:
        return False
    if settings.CLAUDE_MODEL not in PRICES:
        logger.error("No price is known for %s, so it is not asked", settings.CLAUDE_MODEL)
        return False
    since = timezone.now().date() - timedelta(days=BUDGET_DAYS - 1)
    spent = AskUsage.objects.filter(day__gte=since).aggregate(all=Sum("claude_dollars"))["all"] or 0
    return spent + MARGIN < settings.CLAUDE_BUDGET_DOLLARS


def pay(bill: Bill):
    if bill.dollars:
        today = timezone.now().date()
        AskUsage.objects.get_or_create(day=today)
        AskUsage.objects.filter(day=today).update(
            claude_dollars=F("claude_dollars") + Decimal(f"{bill.dollars:.6f}"))


@cache
def _client(key) -> anthropic.Anthropic:
    # Gemini is there for when it does not work, so it is not tried for long
    return anthropic.Anthropic(api_key=key, max_retries=1)


def _schema(declared):
    """A declaration's parameters, whose types Gemini has in capitals"""
    if isinstance(declared, dict):
        return {key: value.lower() if key == "type" and isinstance(value, str) else _schema(value)
                for key, value in declared.items()}
    return declared


@cache
def _tools() -> list[dict]:
    return [{"name": tool["name"], "description": tool["description"],
             "input_schema": _schema(tool.get("parameters") or {"type": "OBJECT", "properties": {}})}
            for tool in tools.DECLARATIONS]


def _block(part) -> dict:
    if "text" in part:
        return {"type": "text", "text": part["text"]}
    result = part["functionResponse"]
    return {"type": "tool_result", "tool_use_id": result["id"],
            "content": json.dumps(result["response"]),
            **({"is_error": True} if "error" in result["response"] else {})}


def _messages(contents, clock) -> list[dict]:
    """The conversation in Claude's form. What was sent once has to be sent the
    same again, so the time stays with the question"""
    question = max(i for i, turn in enumerate(contents)
                   if turn["role"] == "user" and "text" in turn["parts"][0])
    messages = []
    for i, turn in enumerate(contents):
        if turn["role"] == "user":
            parts = [*turn["parts"], {"text": clock}] if i == question else turn["parts"]
            messages.append({"role": "user", "content": [_block(part) for part in parts]})
        elif said := next((part["said"] for part in turn["parts"] if "said" in part), None):
            messages.append({"role": "assistant", "content": said})
        # It has to begin with the reader
        elif messages:
            messages.append({"role": "assistant", "content": [_block(p) for p in turn["parts"]]})
    return messages


def _piece(*parts, **more) -> dict:
    return {"candidates": [{"content": {"parts": list(parts)}, **more}]}


def generate(model, instructions, contents, clock, seconds_left, writing_seconds, mode,
             bill) -> Iterator[dict]:
    """The model's reply in the pieces it comes in. Whatever goes wrong is for
    the next model to make up for"""
    from .gemini import Busy

    until = time.monotonic() + seconds_left + writing_seconds
    try:
        with _client(settings.CLAUDE_API_KEY).messages.stream(
                model=model, max_tokens=MAX_TOKENS,
                # The tools and these are the same for every question of a day
                system=[{"type": "text", "text": instructions,
                         "cache_control": {"type": "ephemeral"}}],
                # And what was looked up is read again after the next look
                cache_control={"type": "ephemeral"},
                messages=_messages(contents, clock), tools=_tools(),
                # It cannot be made to look something up, as Gemini is
                tool_choice={"type": "none" if mode == "NONE" else "auto"},
                output_config={"effort": "low"},
                timeout=max(1, seconds_left)) as stream:
            for event in stream:
                if event.type == "message_start":
                    bill.of(model, event.message.usage, is_whole=False)
                elif event.type == "text":
                    yield _piece({"text": event.text})
                if time.monotonic() > until:
                    logger.warning("%s: cut off, still writing", model)
                    return
            message = stream.get_final_message()
    except anthropic.APITimeoutError:
        raise Busy("That took too long. Try again, or ask something simpler.", 504)
    except anthropic.APIStatusError as error:
        # Also when the credits are used up, or a limit set in the Console
        logger.error("Claude answered %s %s: %s", error.status_code, error.type,
                     error.api_message)
        raise Busy("The assistant is not working right now.")
    except (anthropic.APIError, httpx2.TransportError):
        raise Busy("The assistant cannot be reached right now.")
    bill.of(model, message.usage, is_whole=True)
    if message.stop_reason not in ("end_turn", "tool_use"):
        logger.warning("%s stopped: %s", model, message.stop_reason)
        raise Busy("The assistant could not finish that. Try asking differently.")
    # Its thoughts too, which it has to get back as they came
    yield _piece(
        {"said": [block.to_dict() for block in message.content]},
        *({"functionCall": {"id": block.id, "name": block.name, "args": block.input}}
          for block in message.content if block.type == "tool_use"),
        finishReason=message.stop_reason)
