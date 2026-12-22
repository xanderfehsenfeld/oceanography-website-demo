"""The conversation with Gemini: it picks tools, we run them, it answers.
https://aistudio.google.com/api-reference/generate-content"""

import logging
import re
import time

import requests
from django.conf import settings
from django.utils import timezone

from . import tools

logger = logging.getLogger(__name__)

URL = "https://generativelanguage.googleapis.com/v1beta/models/{}:generateContent"
# The website's proxy gives up at about 30 s
DEADLINE_SECONDS = 25
# How long to wait for a model while there is another to try
PATIENCE_SECONDS = 9
MAX_ROUNDS = 6

INSTRUCTIONS = """\
You answer questions about the ocean data on the LiveOcean website: Puget Sound,
the Salish Sea and the coast from Oregon to Vancouver Island. LiveOcean is a computer model
run by the University of Washington. It is now {now} Pacific time.

- Use the tools for anything about this data or the forecast. Every number about it
  must come from a tool result, or from what the page shows, in this conversation.
  If no tool answers exactly, give the nearest thing one does, and say what it is.
- For background the tools do not cover (rivers, geography, how the ocean works,
  marine life), answer from general knowledge and begin that part with "General
  knowledge, not from our data:". Leave out what you are not sure of.
- Say which dates and area an answer is for.
- These are model results, not measurements. Drifters are simulated particles
  that follow the surface water. A drifter's track length is how far it travels.
- What the page shows is a hint for words such as "here" and "this water", and
  no more. A question that names another place, compares places or is general is
  not about it: use the tools, and never answer that the page does not show it.
- For anything about safety, spills or rescue, add that this is not an official
  forecast.
- The data covers the sea from Oregon to northern Vancouver Island, not only Puget
  Sound. Drifters are only in Puget Sound and in Willapa Bay with Grays Harbor.
- Which river a plume comes from is an estimate: say "probably".
- Give times in Pacific time. Be brief: a few sentences, in plain text without
  Markdown.
- Politely decline only what has nothing to do with the sea, water, weather or
  this region."""


class AskError(Exception):
    """The assistant could not answer; `status` is for our own response"""

    def __init__(self, message, status=502):
        super().__init__(message)
        self.status = status


class Busy(AskError):
    """This model cannot answer now; another may"""


def _generate(model, contents, seconds_left, may_use_tools):
    body = {
        "systemInstruction": {"parts": [{"text": INSTRUCTIONS.format(
            now=f"{timezone.now().astimezone(tools.PACIFIC):%A %Y-%m-%d %H:%M}")}]},
        "contents": contents,
        "tools": [{"functionDeclarations": tools.DECLARATIONS}],
        "toolConfig": {"functionCallingConfig": {
            "mode": "AUTO" if may_use_tools else "NONE"}},
        "generationConfig": {
            "maxOutputTokens": 4096,
            "thinkingConfig": {"thinkingLevel": "LOW"},
        },
    }
    try:
        response = requests.post(
            URL.format(model), json=body,
            headers={"x-goog-api-key": settings.GEMINI_API_KEY},
            timeout=max(1, seconds_left))
    except requests.Timeout:
        raise Busy("That took too long. Try again, or ask something simpler.", 504)
    except requests.RequestException:
        raise AskError("The assistant cannot be reached right now.")
    if response.status_code == 429:
        raise Busy("The assistant has reached its limit. Try again later.", 429)
    if response.status_code == 503:
        raise Busy("The assistant is very busy. Try again in a minute.", 503)
    if not response.ok:
        logger.error("Gemini answered %s: %s", response.status_code, response.text[:500])
        raise AskError("The assistant is not working right now.")
    return response.json()


def answer(messages, context="") -> dict:
    """`messages`: [{"role": "user" or "assistant", "text": ...}], the last
    one the question; `context`: what the page shows beside the chat. Returns
    the answer and the tools it rests on."""
    deadline = time.monotonic() + DEADLINE_SECONDS
    contents = [{"role": "user" if m["role"] == "user" else "model",
                 "parts": [{"text": m["text"]}]} for m in messages]
    if context:
        contents[-1]["parts"].insert(0, {"text": f"[The page shows: {context}]"})
    *others, last = settings.GEMINI_MODELS
    for model in others:
        try:
            return _converse(model, contents, deadline, PATIENCE_SECONDS)
        except Busy as busy:
            logger.warning("%s: %s", model, busy)
    return _converse(last, contents, deadline, DEADLINE_SECONDS)


def _plain(text):
    """Without the Markdown it is asked not to use, and sometimes does: the
    page shows the text as it is"""
    text = re.sub(r"^[ \t]*[*-][ \t]+", "• ", text, flags=re.MULTILINE)
    text = re.sub(r"^#+[ \t]+", "", text, flags=re.MULTILINE)
    return re.sub(r"\*\*(.+?)\*\*", r"\1", text)


def _converse(model, contents, deadline, patience) -> dict:
    # Its own copy: a model starts afresh, without another's thought signatures
    contents = list(contents)
    used = []
    for round_number in range(MAX_ROUNDS):
        seconds_left = deadline - time.monotonic()
        if seconds_left <= 0:
            raise AskError("That took too long. Try a simpler question.", 504)
        reply = _generate(model, contents, min(seconds_left, patience),
                          round_number < MAX_ROUNDS - 1)
        candidate = (reply.get("candidates") or [{}])[0]
        content = candidate.get("content") or {}
        parts = content.get("parts") or []
        calls = [part["functionCall"] for part in parts if "functionCall" in part]

        if not calls:
            text = "".join(part.get("text", "") for part in parts
                           if not part.get("thought")).strip()
            if not text:
                logger.warning("Gemini gave no answer: %s %s",
                               candidate.get("finishReason"), reply.get("promptFeedback"))
                raise AskError("The assistant had no answer to that. Try asking differently.")
            return {"answer": _plain(text), "tools": used}

        # Sent back exactly as it came: it carries the model's thought signatures
        contents.append(content)
        results = []
        for call in calls:
            try:
                result = tools.run(call["name"], call.get("args"))
            except requests.RequestException:
                result = {"error": "the data could not be read right now"}
            used.append({"name": call["name"], "arguments": call.get("args") or {}})
            results.append({"functionResponse": {
                "name": call["name"], "response": result,
                **({"id": call["id"]} if "id" in call else {})}})
        contents.append({"role": "user", "parts": results})
    raise AskError("The assistant could not work that out. Try a simpler question.")
