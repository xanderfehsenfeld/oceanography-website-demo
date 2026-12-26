"""Marks for the sentences that the model forgot to mark: one that gives a
value of the forecast can always be shown on the map."""

import re
from collections.abc import Iterator

from django.utils import timezone

from .scenes import at_level, at_time, is_on_surface, scene_of
from .waters import named_in, namesakes
from .when import time_told

SUBJECTS = [(re.compile(rf"\b(?:{words})\b", re.IGNORECASE), layer) for words, layer in (
    (r"(?:phyto)?plankton", "phytoplankton"),
    (r"temperatures?|warm(?:er|est)?|cold(?:er|est)?|cool(?:er|est)?", "temp"),
    (r"salinity|salt(?:y|ier|iest)?|fresh(?:er|est)?", "salt"),
    (r"oxygen", "oxygen"),
    (r"nitrate", "NO3"),
    (r"pH|acidity|acidic", "PH"),
    (r"aragonite", "ARAG"),
    (r"tides?|sea level|water level", "tide"),
    (r"drifters?", "drifters"),
    (r"deepest|bathymetry", "depth"),
)]
# Not about the forecast, though it has a number
NOT_FORECAST = re.compile(
    r"general knowledge|\b(samples?|sampled|bottles?|measured|measurements?|surveys?|"
    r"in (\w+ )?(19|20)\d\d)\b", re.IGNORECASE)
BOTTOM = re.compile(r"\b(at|near|on|along) the (bottom|sea ?floor|seabed)\b|\bbottom (water|\w+ is)|"
                    r"\bbottom oxygen\b", re.IGNORECASE)
# "0.1" does not end one, nor does anything in a phrase that is marked already
LINK = r"\[[^\[\]\n]*\]\(#\d+\)"
SENTENCE = re.compile(rf"(?:{LINK}|(?!{LINK}).)*?(?:[.!?](?=\s)|\n)", re.DOTALL)
BOLD = re.compile(r"\*\*.*?\*\*")
# Up to so many words, without the punctuation or signs between them
WORD = r"(?:[^\s,.;:!?()\[\]*—]|[.,](?=\d))+"
WORDS = re.compile(rf"{WORD}(?:[ ]{WORD}){{0,8}}")
# A phrase does not end with these
LOOSE_END = re.compile(r"(?: (?:is|are|was|the|a|an|in|at|of|to|and|by|from|with|on|currently|now))+$",
                       re.IGNORECASE)
MOST = 10


def _phrase(sentence, subject) -> tuple[int, int] | None:
    """Where the words to mark are: from the subject on, outside bold text,
    which has no marks. Under a bold name of the subject, what follows it"""
    plain = BOLD.sub(lambda bold: "*" * len(bold[0]), sentence)
    if found := subject.search(plain):
        words = WORDS.match(plain, found.start())
    elif subject.search(sentence):
        last = plain.rfind("*") + 1
        words = WORDS.search(plain, last)
    else:
        return None
    if not words:
        return None
    return words.start(), words.start() + len(LOOSE_END.sub("", words[0]))


class Unmarked:
    """Passes on an answer a sentence at a time. `scenes` are those of the
    model's own marks, to which these are added"""

    def __init__(self, scenes, meant, waters, level="surface", when=""):
        self.scenes, self.meant, self.level, self.when = scenes, meant, level, when
        self.waters = [w for w in waters if w.lower() not in namesakes()]
        self.held = ""

    def feed(self, text) -> Iterator[dict]:
        self.held += text
        while found := SENTENCE.match(self.held):
            self.held = self.held[found.end():]
            yield from self._marked(found[0])

    def finish(self) -> Iterator[dict]:
        rest, self.held = self.held, ""
        if rest:
            yield from self._marked(rest)

    def _marked(self, sentence) -> Iterator[dict]:
        scene, where = self._scene(sentence)
        if scene:
            if scene not in self.scenes:
                self.scenes.append(scene)
                yield {"scene": scene}
            start, end = where
            sentence = f"{sentence[:start]}[{sentence[start:end]}](#{scene['id']}){sentence[end:]}"
        yield {"text": sentence}

    def _scene(self, sentence):
        if ("](" in sentence or not re.search(r"\d", sentence)
                or NOT_FORECAST.search(sentence)):
            return None, None
        first = min(((found.start(), subject, layer) for subject, layer in SUBJECTS
                     if (found := subject.search(sentence))), default=None,
                    key=lambda found: found[0])
        where = first and _phrase(sentence, first[1])
        if not where:
            return None, None
        layer = first[2]
        named = [w for w in named_in(sentence, self.meant) if w.lower() not in namesakes()]
        # The waters named with drifters are mostly those where they end
        waters = self.waters if layer == "drifters" else named or self.waters
        if not waters:
            return None, None
        on_surface = is_on_surface(sentence[:where[1]], sentence[where[1]:])
        depth = "bottom" if BOTTOM.search(sentence) and not on_surface and layer not in ("tide", "drifters", "depth") else None
        asked = f"{layer}{'@' + depth if depth else ''}; {' + '.join(waters)}"
        if not on_surface:
            asked = at_level(asked, self.level)
        when = time_told(sentence, "", self.when, timezone.now())
        scene = scene_of(at_time(asked, when))
        if not scene:
            return None, None
        # The same map again is the same scene, whatever its hours, unless the
        # sentence tells of hours of its own
        same = ["layer", "level", "waters", *(["from", "to"] if when != self.when else [])]
        for other in self.scenes:
            if all(other.get(key) == scene.get(key) for key in same):
                return other, where
        if len(self.scenes) >= MOST:
            return None, None
        return {"id": len(self.scenes) + 1, **scene}, where
