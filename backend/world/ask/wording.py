"""What a few words such as "tides" ask in full: "What are the tides doing in
Elliott Bay?", from the water that is picked and the conversation so far"""

import json
import logging
import re

import requests
from django.conf import settings

from .waters import named_in

logger = logging.getLogger(__name__)

# Kept open: to connect takes longer than the answer does
SESSION = requests.Session()

URL = "https://generativelanguage.googleapis.com/v1beta/models/{}:generateContent"
# The answer waits for it: without it the words are taken as they are
SECONDS = 4
MAX_LENGTH = 200
# Of the conversation, what "and tomorrow?" can be about
MESSAGES = 5
MAX_MESSAGE = 600

WHOLE = re.compile(
    r"\s*(?!(what|how) about\b)(who|what|when|where|why|which|how|is|are|was|were|do|does|did|can|"
    r"could|will|would|should|has|have|show|tell|compare|find|give|list|explain|describe)"
    r"('s|’s)?\s+\S+\s+\S", re.IGNORECASE)

INSTRUCTIONS = """\
A reader of a website about the sea (Puget Sound, the Salish Sea and the coast from Oregon to
Vancouver Island: tides, salinity, temperature, oxygen, plankton, drifters, river plumes, samples)
typed a few words instead of a whole question. Write the question they mean: one short,
natural, grammatically correct question that ends with a question mark.
- Always say which water it is about, by name: the one they named, else the one picked on the
  map, else the one the conversation is about. Only without any of these name none.
- When they only name a time, a depth or a water, ask the question before it about that.
- Correct their spelling. Keep every place, time, depth and subject they gave, and add no other.
- If they ask nothing about the sea, such as a greeting or thanks, write only: NONE
Write only the question."""


def is_whole(question) -> bool:
    return bool(WHOLE.match(question))


def in_full(messages, context) -> str | None:
    """The last message as a whole question; None when it is one, or when it
    is not clear what it would be"""
    typed = messages[-1]["text"].strip()
    if not settings.GEMINI_API_KEY or is_whole(typed) or len(typed) > MAX_LENGTH:
        return None
    before = [f"{m['role']}: {m['text'][:MAX_MESSAGE]}" for m in messages[:-1][-MESSAGES:]]
    said = "\n".join(["Conversation so far:", *(before or ["(none)"]),
                      f"The page: {context or '(nothing is picked)'}", f"Typed: {typed}"])
    try:
        response = SESSION.post(
            URL.format(settings.GEMINI_MODELS[0]), timeout=SECONDS,
            headers={"x-goog-api-key": settings.GEMINI_API_KEY},
            json={"systemInstruction": {"parts": [{"text": INSTRUCTIONS}]},
                  "contents": [{"role": "user", "parts": [{"text": said}]}],
                  "generationConfig": {"maxOutputTokens": 256, "temperature": 0,
                                       "thinkingConfig": {"thinkingLevel": "MINIMAL"}}})
        response.raise_for_status()
        parts = response.json()["candidates"][0]["content"]["parts"]
        full = "".join(p.get("text", "") for p in parts if not p.get("thought")).strip()
    except (requests.RequestException, json.JSONDecodeError, KeyError, IndexError) as error:
        logger.warning("No whole question: %s", type(error).__name__)
        return None
    if not full.endswith("?") or "\n" in full or len(full) > MAX_LENGTH or full.rstrip("?").lower() == typed.rstrip("?").lower():
        return None
    # A water that nobody named would be answered about
    known = {name.lower() for text in [context, *(m["text"] for m in messages)]
             for name in named_in(text)}
    return full if all(name.lower() in known for name in named_in(full)) else None
