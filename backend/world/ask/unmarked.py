"""Marks for the sentences that the model forgot to mark: one that gives a
value of the forecast, or speaks of the model's grid, can always be shown on
the map. A mark that it wrote after its words is put round them here.

So are the places where drifters end up, "Admiralty Inlet (25)": each shows
those 25. And a water that is named beside a value of another, "Dabob Bay is
also salty": it shows the same there, not only where it is."""

import re
from collections.abc import Iterator
from datetime import datetime

from django.utils import timezone

from .cited import DECIMAL, Cited
from .regions import regions
from .scenes import (DRIFTERS, FIELDS, WORD, at_level, at_time, last_words, level_said, scene_of,
                     tells_of_past)
from .tools import PACIFIC
from .waters import any_name, named_in, namesakes
from .when import time_asked, time_told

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
MOST_PLACES = 12
MOST_ALSO = 8
LINKED = re.compile(r"\]\(#(\d+)\)")
DRIFTING = re.compile(r"\bdrift", re.IGNORECASE)
# "Admiralty Inlet (25)", "**Admiralty Inlet**: 25"; not "(25%)" or "25.5"
COUNT_AFTER = re.compile(r"(?:\*\*)?:?(?:\*\*)? ?(\()?(\d+)\b(?![.,]\d| ?%)(?(1)(\))?)")
# "a little north of Port Madison" is not in it
BESIDE = re.compile(r"\b(?:(?:north|south|east|west|out|short)\w* of|near|off|from|outside|beyond|past)"
                    r"(?: the)? (?:\*\*)?$", re.IGNORECASE)
WHOLE_NUMBER = re.compile(r"(?<![\d.,])\d+\b(?![.,]\d| ?%)")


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
        # Whether the paragraph is about drifters so far
        self.is_drift = False
        self.places: list[dict] = []
        self.also: list[dict] = []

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
        yield from self._places_in(sentence)

    def _places_in(self, sentence) -> Iterator[dict]:
        """The sentence, its places where drifters end up linked to those"""
        shown = {str(scene["id"]): scene for scene in self.scenes}
        links = [shown[i]["layer"] for i in LINKED.findall(sentence) if i in shown]
        if links or DRIFTING.search(sentence):
            self.is_drift = links[-1] in DRIFTERS if links else True
        like = None if self.is_drift else self._shown_like(sentence, links)
        linked, end = "", 0
        for name in any_name().finditer(sentence) if self.cited.drifters or like else ():
            found = (self._drifters_at(name, sentence) if self.cited.drifters else None) or (
                like and self._same_at(name, sentence, like))
            if not found:
                continue
            scene, (start, until) = found
            if scene not in self.scenes:
                self.scenes.append(scene)
                (self.places if "into" in scene else self.also).append(scene)
                yield {"scene": scene}
            linked += f"{sentence[end:start]}[{sentence[start:until]}](#{scene['id']})"
            end = until
        if "\n" in sentence:
            self.is_drift = False
        yield {"text": linked + sentence[end:]}

    def _shown_like(self, sentence, links) -> dict | None:
        """The scene of the forecast that the waters named in a sentence are
        shown like: the one linked in it, or the last of what it speaks of.
        None if the answer shows no such thing"""
        if NOT_FORECAST.search(sentence) or tells_of_past(sentence) or self.cited.is_of_the_record:
            return None
        shown = {str(scene["id"]): scene for scene in self.scenes}
        if links:
            last = shown[[i for i in LINKED.findall(sentence) if i in shown][-1]]
            return last if last["layer"] in FIELDS else None
        said = min(((found.start(), layer) for subject, layer in SUBJECTS if layer in FIELDS
                    and (found := subject.search(sentence))), default=None)
        return said and next((scene for scene in reversed(self.scenes)
                              if scene["layer"] == said[1]), None)

    def _same_at(self, name, sentence, like) -> tuple[dict, tuple[int, int]] | None:
        """What a scene shows, in a water that is named outside a link"""
        start, end = name.span()
        if (any(link.start() <= start < link.end() for link in re.finditer(LINK, sentence))
                or BESIDE.search(sentence[:start])):
            return None
        if bold := next((b for b in BOLD.finditer(sentence) if b.start() < start < b.end()), None):
            # A link goes round all of the bold text: there are none in it
            if bold[0].strip("*").rstrip(": ") != name[0]:
                return None
            start, end = bold.span()
        [water] = named_in(name[0], self.meant)
        scene = scene_of(f"{like['layer']}@{like.get('level', 'surface')}; {water}")
        if not scene:
            return None
        scene |= {"from": like["from"], "to": like["to"]}
        same = ["layer", "level", "waters", "from", "to"]
        for other in self.scenes:
            if "into" not in other and all(other.get(key) == scene.get(key) for key in same):
                return other, (start, end)
        if len(self.also) >= MOST_ALSO:
            return None
        return {"id": len(self.scenes) + 1, **scene}, (start, end)

    def _drifters_at(self, name, sentence) -> tuple[dict, tuple[int, int]] | None:
        """The drifters that are in a place at the hour that is meant, and the
        words to link: the hour when as many are there as is said, or else the
        nearest to the one that is told"""
        start, end = name.span()
        if any(link.start() <= start < link.end() for link in re.finditer(LINK, sentence)):
            return None
        [water] = named_in(name[0], self.meant)
        groups = [group for group in self.cited.drifters if water in group["ends"]]
        count = COUNT_AFTER.match(sentence, end)
        counted = [g for g in groups if count and g["ends"][water] == int(count[2])]
        if not counted and (not self.is_drift or tells_of_past(sentence)
                            or BESIDE.search(sentence[:start])):
            return None
        numbers = {int(number) for number in WHOLE_NUMBER.findall(sentence)}
        groups = counted or [g for g in groups if g["ends"][water] in numbers] or groups
        if not groups:
            return None
        hour = self._hour_told(sentence)
        group = groups[0] if hour is None else min(
            groups, key=lambda g: abs(datetime.fromisoformat(g["to"]) - hour))
        if bold := next((b for b in BOLD.finditer(sentence) if b.start() < start < b.end()), None):
            # A link goes round all of the bold text: there are none in it
            if bold[0].strip("*").rstrip(": ") != name[0]:
                return None
            start, end = bold.span()
        elif counted and count[3]:
            end = count.end()
        scene = self._ending(group, water)
        return (scene, (start, end)) if scene else None

    def _hour_told(self, sentence) -> datetime | None:
        """The end of the hours that a sentence tells of, or else of those that
        the drifters shown last are played"""
        if told := time_asked(sentence, timezone.now()):
            return datetime.fromisoformat(told.partition(" to ")[2]).replace(tzinfo=PACIFIC)
        return next((datetime.fromisoformat(scene["to"]) for scene in reversed(self.scenes)
                     if scene["layer"] in DRIFTERS and "into" not in scene and "to" in scene), None)

    def _ending(self, group, water) -> dict | None:
        """The scene of those of a group that end in a water"""
        # Counted by its own name: not the basin that is called the same, which
        # has more waters
        into = {"water": water, "waters": [region["id"] for region in regions()
                                           if region["name"] == water]}
        whole = scene_of(f"drifters; {group['water']}; {group['from']} to {group['to']}")
        # Other hours are played than those that were counted
        if not whole or any(datetime.fromisoformat(whole[key]) != datetime.fromisoformat(group[key])
                            for key in ("from", "to")):
            return None
        for other in self.places:
            if (other["into"], other["waters"], other["from"], other["to"]) == (
                    into, whole["waters"], whole["from"], whole["to"]):
                return other
        if len(self.places) >= MOST_PLACES:
            return None
        return {"id": len(self.scenes) + 1, **whole, "into": into}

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
        same = ["layer", "level", "waters", "into", *(["from", "to"] if when != self.when else [])]
        for other in self.scenes:
            if all(other.get(key) == scene.get(key) for key in same):
                return other, where
        if len(self.scenes) >= MOST:
            return None, None
        return {"id": len(self.scenes) + 1, **scene}, where
