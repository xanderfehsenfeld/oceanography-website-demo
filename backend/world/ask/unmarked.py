"""Marks for the sentences that the model forgot to mark: one that gives a
value of the forecast, or speaks of the model's grid, can always be shown on
the map. A mark that it wrote after its words is put round them here."""

import re
from collections.abc import Iterator

from django.utils import timezone

from .cited import DECIMAL, Cited
from .scenes import (FIELDS, WORD, at_level, at_time, last_words, level_said, scene_of,
                     tells_of_past)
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
# How the model divides the sea up, with the words that lead to it: shown
# without a number too. Cells can also be alive
GRID = re.compile(
    r"\b(?:(?:splits?|divides?|cuts?) (?:\w+ ){1,4}into (?:\w+ ){0,2})?"
    r"(?:grid|boxes|(?<!plankton )(?<!algal )(?<!algae )(?<!living )cells?)\b", re.IGNORECASE)
# Not about the forecast, though it has a number
NOT_FORECAST = re.compile(
    r"general knowledge|\b(samples?|sampled|bottles?|measured|measurements?|surveys?|"
    r"in (\w+ )?(19|20)\d\d)\b", re.IGNORECASE)
# "0.1" does not end one, nor does anything in a phrase that is marked already
LINK = r"\[[^\[\]\n]*\]\(#\d+\)"
SENTENCE = re.compile(rf"(?:{LINK}|(?!{LINK}).)*?(?:[.!?](?=\s)|\n)", re.DOTALL)
BOLD = re.compile(r"\*\*.*?\*\*")
# An id is for a mark only, with the brackets that were round one
ID_SAID = re.compile(r" ?\((?:v\d+(?:,? (?:and )?v\d+)*)?\)|"
                     r" ?(?<![\w/.])v\d+\b(?:,? (?:and )?v\d+\b)*")
WITHOUT_WORDS = re.compile(r"\[\](\(#\d+\))")
WORDS = re.compile(rf"{WORD}(?:[ ]{WORD}){{0,8}}")
# A phrase does not end with these
LOOSE_END = re.compile(r"(?: (?:is|are|was|the|a|an|in|at|of|to|and|by|from|with|on|currently|now))+$",
                       re.IGNORECASE)
# "5:00 PM" is not cut after the 5
REST_OF_TIME = re.compile(r"(?<=\d):\d\d(?: ?[AP]M\b)?")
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
    if rest := REST_OF_TIME.match(plain, words.end()):
        return words.start(), rest.end()
    return words.start(), words.start() + len(LOOSE_END.sub("", words[0]))


class Unmarked:
    """Passes on an answer a sentence at a time. `scenes` are those of the
    model's own marks, to which these are added"""

    def __init__(self, scenes, meant, waters, level="surface", when="", cited=None):
        self.cited = cited or Cited()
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
        sentence = ID_SAID.sub("", sentence)
        while link := WITHOUT_WORDS.search(sentence):
            before, start = sentence[:link.start()], last_words(sentence[:link.start()])
            if start is not None:
                before = f"{before[:start]}[{before[start:]}]{link[1]}"
            sentence = before + sentence[link.end():]
        scene, where = self._scene(sentence)
        if scene:
            if scene not in self.scenes:
                self.scenes.append(scene)
                yield {"scene": scene}
            start, end = where
            sentence = f"{sentence[:start]}[{sentence[start:end]}](#{scene['id']}){sentence[end:]}"
        yield {"text": sentence}

    def _scene(self, sentence):
        if "](" in sentence or NOT_FORECAST.search(sentence) or tells_of_past(sentence):
            return None, None
        # Once is enough. Of the model in general it is all of the grid, whatever
        # water is named beside it: how uneven it is shows only there
        if ((where := _phrase(sentence, GRID))
                and not any(scene["layer"] == "grid" for scene in self.scenes)):
            waters = self.waters or ["Everywhere"]
            return self._new(f"grid; {' + '.join(waters)}", where, sentence)
        if not re.search(r"\d", sentence):
            return None, None
        subjects = sorted(((found.start(), subject, layer) for subject, layer in SUBJECTS
                           if (found := subject.search(sentence))), key=lambda found: found[0])
        for _, subject, layer in subjects:
            where = _phrase(sentence, subject)
            if where and (asked := self._by_number(sentence, layer, where)):
                return self._new(asked, where, sentence)
        where = subjects and _phrase(sentence, subjects[0][1])
        if not where:
            return None, None
        layer = subjects[0][2]
        named = [w for w in named_in(sentence, self.meant) if w.lower() not in namesakes()]
        # The waters named with drifters are mostly those where they end
        waters = self.waters if layer == "drifters" else named or self.waters
        if not waters:
            return None, None
        asked = at_level(f"{layer}; {' + '.join(waters)}", self.level,
                         sentence[:where[1]], sentence[where[1]:])
        return self._new(asked, where, sentence)

    def _by_number(self, sentence, layer, where) -> str | None:
        """The mark for the value that is given: the tools found it, so it is
        known where. Of several with the same value it is the one in the water
        and at the depth that the sentence is about"""
        if layer not in FIELDS:
            return None
        start, end = where
        given = [*DECIMAL.findall(sentence[start:]), *DECIMAL.findall(sentence[:start])[::-1]]
        named = named_in(sentence, self.meant) or self.waters
        level = level_said(sentence[:end], sentence[end:]) or self.level
        for number in given:
            if found := self.cited.of_number(number, layer):
                return max(found, key=lambda view: (view.water in named, view.level == level)).mark
        return None

    def _new(self, asked, where, sentence):
        if self.cited.is_of_the_record and re.split("[@;]", asked)[0] in FIELDS:
            return None, None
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
