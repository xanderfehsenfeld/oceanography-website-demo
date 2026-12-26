"""The time a question asks about: "tomorrow morning", "at 6 pm"."""

import re
from datetime import datetime, timedelta

from .tools import PACIFIC

DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
# Hours of the day, from and to
PARTS = {"morning": (6, 12), "afternoon": (12, 18), "evening": (17, 23), "tonight": (18, 30),
         "overnight": (18, 30), "night": (18, 30), "midnight": (21, 27), "noon": (10, 14)}
NUMBERS = {word: number for number, word in enumerate(
    "one two three four five six seven eight nine ten eleven twelve".split(), 1)}
DAY = re.compile(rf"\b(today|tomorrow|yesterday|weekend|{'|'.join(DAYS)})\b")
PART = re.compile(rf"\b({'|'.join(PARTS)})s?\b")
O_CLOCK = re.compile(r"\b(\d{1,2})(?::\d\d)? ?([ap])\.?m\b")
AHEAD = re.compile(rf"\b(?:next|in|within|coming) (\d{{1,2}}|{'|'.join(NUMBERS)}) (hour|day)s?\b")
# Named in a way that is left to the model
OTHER = re.compile(r"\b(\d{4}-\d\d-\d\d|\d{1,2}:\d\d|(jan|febr)uary|march|april|may \d+|june|july|"
                   r"august|(septem|octo|novem|decem)ber|(next|first|last|past) \w* ?(hours?|days?))\b")
# Round "at 6 pm"
ROUND_HOURS = 2


def time_asked(question, now) -> str | None:
    """The hours a question is about, "from to until" in Pacific time; empty
    when it names some that are not understood here, None when it names none.
    "Now" is none: the whole forecast has it, and what comes after."""
    text, now = question.lower(), now.astimezone(PACIFIC)
    if ahead := AHEAD.search(text):
        count = NUMBERS.get(ahead[1]) or int(ahead[1])
        return _hours(now, now + timedelta(**{f"{ahead[2]}s": count}))
    day, part, clock = DAY.search(text), PART.search(text), O_CLOCK.search(text)
    if not (day or part or clock):
        return "" if OTHER.search(text) else None
    midnight = now.replace(hour=0, minute=0, second=0, microsecond=0, tzinfo=None)
    first, last = 0, 24
    if day:
        name = day[1]
        midnight += timedelta(days={"today": 0, "tomorrow": 1, "yesterday": -1}.get(
            name, ((5 if name == "weekend" else DAYS.index(name)) - now.weekday()) % 7
            if name in (*DAYS, "weekend") else 0))
        if name == "weekend":
            last = 48
    if clock:
        hour = int(clock[1]) % 12 + (12 if clock[2] == "p" else 0)
        first, last = hour - ROUND_HOURS, hour + ROUND_HOURS
    elif part:
        first, last = PARTS[part[1]]
    return _hours(midnight + timedelta(hours=first), midnight + timedelta(hours=last))


def _hours(begin: datetime, until: datetime) -> str:
    return " to ".join(f"{moment:%Y-%m-%dT%H:%M}" for moment in (begin, until))
