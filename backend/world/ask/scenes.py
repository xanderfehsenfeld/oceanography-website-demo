"""What the map shows for a phrase of an answer.

The model marks a phrase with what to show for it, by the id that came with
the values (cited.py) or, for what has none, in words:

    [much saltier below](show: v5)
    [drifting out past West Point](show: drifters; Elliott Bay; 2026-12-23T12:00 to 2026-12-23T18:00)

Each mark is checked here and becomes a scene for the page, and the phrase a
link to it: [drifting out past West Point](#1). A mark that makes no sense is
dropped and its phrase stays, so the model cannot put anything on the map but
these."""

import re
from datetime import UTC, datetime, timedelta

import requests
from django.utils import timezone

from . import fields, plumes, samples, tools
from .cited import ID, Cited
from .regions import regions
from .waters import UnknownWater, find_water, numbers_of, which
from .when import time_told

FIELDS = ["temp", "salt", "oxygen", "phytoplankton", "NO3", "PH", "ARAG"]
LEVELS = ["surface", "10", "30", "100", "bottom"]
# What else can be shown: the sea level, drifters that are in a water or that
# come into it, single drifters by their ids, fresh plumes, where samples
# were taken, one sample beside the model, only where it is, or the lines of
# the model's own grid
OTHERS = ["tide", "depth", "drifters", "arriving", "drifter", "plumes", "samples", "sample",
          "place", "grid"]
DRIFTERS = ["drifters", "arriving", "drifter"]
# Other names for one, such as that of the forecast's own variable
ALSO = {"zeta": "tide", "height": "tide", "water height": "tide", "sea level": "tide",
        "bathymetry": "depth", "sea floor": "depth", "seafloor": "depth", "sea_floor": "depth",
        "grid lines": "grid", "cells": "grid", "mesh": "grid", "resolution": "grid"}
MAX_WATERS = 4
MAX_POINTS = 400
# The fresh water's own subject: elsewhere the rivers' names would be clutter
WITH_RIVERS = ["salt", "plumes", "place"]
MAX_RIVERS = 4
FORECAST_HOURS = 72
DEFAULT_HOURS = 24
MIN_HOURS = 3

# "show:" is forgotten now and then: whatever is no link is a mark all the same
# A water's name can have brackets of its own: "Johnstone Strait (East)"
INNER = r"(?:[^()\n]|\([^()\n]*\))*"
MARK = re.compile(
    rf"\[([^\[\]\n]{{1,300}})\]\(\s*(?:show:)?([^()\n;]*(?:;{INNER})?)\)")
IS_LINK = re.compile(r"\s*(https?:|/|#)")
# A mark round no words: "(show: tide; Elliott Bay)", also in brackets
BARE = re.compile(rf"\[?\s*\(\s*show:({INNER})\)\s*\]?")
# One in the wrong brackets: "[temp@100; Elliott Bay]", "[show: sample@salt; 12]"
SQUARE = re.compile(r"\[\s*(?:show:([^\[\]\n]*)|(\w+(?:@\w+)?\s*;[^\[\]\n]*|v\d+(?:,\s*v\d+)*))\]")
# Where a mark can begin, though only its first letters may have come
BEGINS = re.compile(r"\[|\(\s*(?:show:|(?:s|sh|sho|show)?$)")
# The longest a mark can be: text is held back no longer for one
LONGEST = 540


def _moment(text) -> datetime | None:
    try:
        moment = datetime.fromisoformat(text.strip())
    except ValueError:
        return None
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=tools.PACIFIC)
    return moment.astimezone(UTC)


def _window(text) -> tuple[datetime, datetime]:
    """The hours to play, within the forecast's three days: all of them when
    none are given, or none that are in it."""
    start = datetime.fromisoformat(fields.latest()["start"]).astimezone(UTC)
    end = start + timedelta(hours=FORECAST_HOURS)
    first, _, last = text.partition(" to ")
    begin, until = _moment(first), _moment(last)
    if begin is None or begin >= end or (until or begin) < start:
        return start, end
    begin = max(start, min(begin, end - timedelta(hours=MIN_HOURS)))
    if until is None or until <= begin:
        until = begin + timedelta(hours=DEFAULT_HOURS)
    return begin, min(end, max(until, begin + timedelta(hours=MIN_HOURS)))


def _tide(name, numbers) -> dict:
    """The sea level over the whole forecast, to go with the scene's time"""
    manifest = fields.latest()
    if not fields.cells_in(numbers).any():
        return {}
    return {"tide": {"where": name, "start": manifest["start"],
                     "metres": tools.sea_level(manifest, name)}}


def _rivers(numbers) -> dict:
    """The mouths of the nearest rivers, to be named on the map"""
    near = plumes.rivers_near(fields.cells_in(numbers), MAX_RIVERS)
    return {"rivers": [[re.sub(r" \(.*\)", "", r["river"]), r["lat"], r["lon"]]
                       for r in near]} if near else {}


def _plume_edge(numbers) -> dict:
    """The river whose plume covers most of the waters now, and the salinity
    at the plume's edge"""
    _, found = plumes.plumes_now()
    g = fields.grid()
    inside = fields.cells_in(numbers)

    def covered(plume):
        cells = plume["cells"]
        return float(g["area"][cells[inside[cells]]].sum())

    plume = max(found, key=covered, default=None)
    if plume is None or not covered(plume):
        return {}
    return {"river": plume["river"],
            "edge": round(plume["surroundings"] - plumes.FRESHER, 2)}


def _single_drifters(ids) -> dict | None:
    """Drifters alone, over their own whole forecast, with their paths: it can
    be another forecast than the one the page has"""
    try:
        found = tools.drifter_paths([part.strip() for part in ids.split("+")][:MAX_WATERS])
        times, starts = found["times"], [region for region in found["starts"] if region]
        scene = {
            "layer": "drifter",
            "water": " and ".join(dict.fromkeys(r["name"] for r in starts)) or "Unnamed water",
            "waters": list(dict.fromkeys(r["id"] for r in starts)),
            "from": times[0].isoformat(), "to": times[-1].isoformat(),
            "hours": [(time - times[0]).total_seconds() / 3600 for time in times],
            "paths": [[[round(x, 5), round(y, 5)] for x, y in path] for path in found["paths"]],
            "km": found["km"],
        }
        if starts:
            name = starts[0]["name"]
            scene |= _tide(name, numbers_of(name)[1])
    except (requests.RequestException, tools.ToolError):
        return None
    return scene


def _single_sample(number, variable) -> dict | None:
    """One sample, bottle by bottle, with the model's values beside it"""
    cast = samples.cast_by_number(int(number)) if number.isdecimal() else None
    variable = next((v for v in samples.VARIABLES if v.lower() == variable.lower()), "salt")
    if cast is None or samples.off_by(cast, variable) is None:
        return None
    depths, measured, model = cast.profiles[variable]
    return {"layer": "sample", "water": cast.region["name"] if cast.region else "Unnamed water",
            "waters": [cast.region["id"]] if cast.region else [],
            "points": [[cast.lat, cast.lon]], "depths": [depths],
            "sample": {"day": cast.day, "station": cast.station, "by": cast.source,
                       "variable": variable, "depths": depths, "measured": measured,
                       "model": model,
                       "was": samples.in_words(variable, samples.off_by(cast, variable))}}


def _within_reach(level, numbers) -> str:
    """The bottom, for a depth that none of the waters has"""
    if not level.isdecimal():
        return level
    try:
        deepest = fields.deepest(fields.cells_in(numbers))
    except requests.RequestException:
        return level
    return "bottom" if deepest and deepest[2] < int(level) else level


def scene_of(text) -> dict | None:
    """The scene a mark asks for: "layer; water + water; from to until". None
    if there is no such thing"""
    layer, waters, when, *_ = [*(part.strip() for part in text.split(";")), "", "", ""]
    layer, _, level = layer.partition("@")
    layer = ALSO.get(layer.strip().lower(), layer)
    layer = next((known for known in FIELDS + OTHERS if known.lower() == layer.lower()), None)
    if layer == "sample":
        return _single_sample(waters, level.strip())
    # "30", "30 m" or "30m"
    level = re.sub(r"(?<=\d)\s*m$", "", level.strip().lower()) or "surface"
    if layer is None or level not in LEVELS:
        return None
    if layer == "drifter":
        return _single_drifters(waters)
    if layer == "grid":
        # Often marked without a water, when the model in general is meant
        waters = waters or "Everywhere"
    names, numbers = [], frozenset()
    try:
        for water in waters.split("+")[:MAX_WATERS]:
            name, found = numbers_of(water)
            names.append(name)
            numbers |= found
    except UnknownWater:
        return None
    is_whole = "Everywhere" in names
    scene = {"layer": layer, "water": " and ".join(names),
             # None in particular is the whole map
             "waters": [] if is_whole else [regions()[i - 1]["id"] for i in sorted(numbers)]}
    if layer in FIELDS:
        scene["level"] = _within_reach(level, numbers)
    if layer == "depth":
        try:
            deepest = fields.deepest(fields.cells_in(numbers))
        except requests.RequestException:
            return None
        return scene | ({"deepest": [*deepest[:2], round(deepest[2])]} if deepest else {})
    if layer == "grid":
        # A water without cells is shown too: how it falls between the lines
        try:
            sizes = fields.cell_sizes(fields.cells_in(numbers))
        except requests.RequestException:
            return None
        return scene | {"cells": {"count": sizes.size, "across": [
            round(float(sizes.min())), round(float(sizes.max()))] if sizes.size else None}}
    if layer == "samples":
        checks = [find_water(name)[1] for name in names]
        casts = samples.casts_in(lambda region: any(is_in(region) for is_in in checks))
        if not casts:
            return None
        shown = casts[::-(-len(casts) // MAX_POINTS)]
        return scene | {"points": [[cast.lat, cast.lon] for cast in shown],
                        "depths": [samples.depths_of(cast) for cast in shown],
                        "casts": len(casts)}
    try:
        if layer in WITH_RIVERS and not is_whole:
            scene |= _rivers(numbers)
        if layer == "place":
            return scene
        begin, until = _window(when)
        scene |= {"from": begin.isoformat(), "to": until.isoformat()}
        scene |= _tide(names[0], numbers)
        if layer == "plumes":
            scene |= _plume_edge(numbers)
    except (requests.RequestException, tools.ToolError):
        return None
    return scene


def level_asked(question) -> str:
    """The level that a question is about, "100" for "at 90 metres deep", if
    it is not the surface"""
    if re.search(r"\b(bottom|sea ?floor|seabed)\b", question, re.IGNORECASE):
        return "bottom"
    found = re.search(r"\b(\d{1,3})[ -]?(?:m|met(?:er|re)s?)\b(?! (?:away|wide|long|high|tall))",
                      question, re.IGNORECASE)
    if not found or not int(found[1]):
        return "surface"
    return _nearest_level(int(found[1]))


def _nearest_level(metres) -> str:
    return min(LEVELS[:-1], key=lambda level: abs(
        (0 if level == "surface" else int(level)) - metres))


BELOW = re.compile(r"(?<!\bjust )\b(?:below|beneath|under) the surface\b", re.IGNORECASE)
# "warmer than the surface" is not about the surface, nor "fresher than the
# deep water" about that
COMPARED = re.compile(
    r"\b(?:than|from|to|with|as|below|under|beneath)\s+(?:\w+\s+){0,3}surface\b|"
    r"\b(?:than\s+(?:\w+\s+){0,4}|(?:from|to|with|as|by)\s+(?:the\s+)?)"
    r"(?:bottom|sea ?floor|seabed|deep(?:er|est)?|depths)\b", re.IGNORECASE)
# A number is a depth only where it is said to be: not "2 m waves", "5 m/s"
_METRES = r"(\d+)[ -]?(m|met(?:er|re)s?|ft|feet|foot)\b(?!/| (?:away|wide|long|high|tall))"
DEPTH_SAID = re.compile(
    rf"\b(?:at|near|around|about|roughly|below|beneath|under|depths? of)\s+(?:about |around )?{_METRES}|"
    rf"(?<![\d.]){_METRES}(?= (?:deep|down)\b)|"
    r"\b(surface|bottom|sea ?floor|seabed)\b|"
    # Not Deep Bay
    r"\b((?-i:[Dd]eep(?:er|est)?\b(?! [A-Z]))|depths?\b)", re.IGNORECASE)
NUMBERED_DEEP = re.compile(rf"({_METRES}) (?:deep|down)\b", re.IGNORECASE)
DEEP = "deep"
METRES_PER_FOOT = 0.3048


def _depths_in(text) -> list[str]:
    text = COMPARED.sub("", BELOW.sub(DEEP, text))
    # "30 m deep" is one depth, not two
    text = NUMBERED_DEEP.sub(r"at \1", text)
    found = []
    for number, unit, _, _, named, vague in DEPTH_SAID.findall(text):
        if number:
            metres = int(number) * (METRES_PER_FOOT if unit.lower().startswith("f") else 1)
            found.append(_nearest_level(metres))
        elif named:
            found.append("surface" if named.lower() == "surface" else "bottom")
        elif vague:
            found.append(DEEP)
    return found


def level_said(said, then="") -> str | None:
    """The level that a phrase is about: the last depth that is `said`, up to
    its end, or else the first one `then`. DEEP where it is only said to be
    deep, None where no depth is"""
    return next(iter([*_depths_in(said)[-1:], *_depths_in(then)[:1]]), None)


def at_time(asked, when) -> str:
    """A mark with the hours that its phrase or the question is about
    (when.py), if it gives none. When neither names a time it is about the
    whole forecast, whatever the mark says"""
    layer, waters, given = (*asked.split(";"), "", "")[:3]
    return f"{layer};{waters};{'' if when is None else given.strip() or when}"


def at_level(asked, level, said="", then="") -> str:
    """A mark at the depth that its sentence says, whatever the question was
    about, or else at the `level` asked about. One that has a depth keeps it:
    the model knows better than its wording tells"""
    mark, _, rest = asked.partition(";")
    layer, _, given = (part.strip() for part in mark.partition("@"))
    if layer.lower() not in [field.lower() for field in FIELDS] or given:
        return asked
    here = level_said(said, then)
    if here == DEEP:
        here = level if level != "surface" else "bottom"
    return f"{layer}@{here or level};{rest}"


SENTENCE_END = re.compile(r"[.!?]\s|\n")


class Marks:
    """Turns marks into scenes in a text that comes in pieces"""

    def __init__(self, meant=None, level="surface", when="", cited=None):
        self.meant, self.level, self.when = meant or {}, level, when
        self.cited = cited or Cited()
        self.held = ""
        self.said = ""  # of the sentence so far
        self.scenes: list[dict] = []

    def _asked(self, asked, said="", phrase="") -> str:
        """The mark in full. By its id it is known what it shows; in words the
        depth is that of the sentence"""
        when = time_told(phrase, said, self.when, timezone.now())
        if ID.match(asked):
            # An id that was never given out shows nothing
            return at_time(self.cited.mark(asked, phrase) or "", when)
        return at_level(self._meant(self.cited.in_words(asked, phrase), when), self.level,
                        said + phrase)

    def _meant(self, asked, when) -> str:
        return at_time(";".join(which(part, self.meant) for part in asked.split(";")), when)

    def feed(self, piece) -> tuple[str, list[dict]]:
        """The text that is ready, and the scenes it links to"""
        self.held += piece
        ready, new = "", []
        while True:
            begins = BEGINS.search(self.held)
            if not begins:
                ready, self.held = ready + self.held, ""
                break
            start = begins.start()
            ready, self.held = ready + self.held[:start], self.held[start:]
            if (mark := MARK.match(self.held)) and not IS_LINK.match(mark[2]):
                phrase, asked = mark.groups()
                scene = scene_of(self._asked(
                    asked, SENTENCE_END.split(self.said + ready)[-1], phrase))
                if scene:
                    scene = {"id": len(self.scenes) + 1, **scene}
                    self.scenes.append(scene)
                    new.append(scene)
                    phrase = f"[{phrase}](#{scene['id']})"
                ready, self.held = ready + phrase, self.held[mark.end():]
            elif self._may_become_a_mark():
                break
            elif bare := BARE.match(self.held) or SQUARE.match(self.held):
                # There are no words to link, but the map can show it: first,
                # if there is nothing else yet
                asked = next(filter(None, bare.groups()), "")
                if not self.scenes and (scene := scene_of(
                        self._asked(asked) if ID.match(asked) else self._meant(asked, self.when))):
                    self.scenes.append({"id": 1, **scene})
                    new.append(self.scenes[0])
                self.held = self.held[bare.end():]
            elif self.held[0] == "(":
                ready, self.held = ready + "(", self.held[1:]
            else:
                # A bracket like any other. A broken mark leaves its phrase
                broken = re.match(rf"\[([^\[\]\n]*)\]\(\s*show:{INNER}\)?", self.held)
                ready += broken[1] if broken else "["
                self.held = self.held[broken.end() if broken else 1:]
        self.said = SENTENCE_END.split(self.said + ready)[-1]
        return ready, new

    def _may_become_a_mark(self):
        return len(self.held) < LONGEST and re.fullmatch(
            rf"\[[^\[\]\n]*(\](\({INNER}(\([^()\n]*)?)?)?|"
            rf"\(\s*(s|sh|sho|show|show:{INNER}(\([^()\n]*)?)?",
            self.held) is not None

    def finish(self) -> str:
        """What was held back, when nothing more comes"""
        self.held = SQUARE.sub("", self.held)
        broken = re.match(r"\[([^\[\]\n]*)|\(\s*show:()", self.held)
        rest, self.held = ((broken[1] or "") if broken else self.held), ""
        return rest


def without_marks(text) -> str:
    return re.sub(r"\[([^\[\]\n]+)\]\(#\d+\)", r"\1", text)
