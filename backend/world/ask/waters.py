"""The waters that can be asked about, by name: one the map names, one of
Puget Sound's basins, a group of them, or those round a place on land. Free of the database, so that the
pipeline (oceanpipe/digest.py) can use it too."""

import json
import re
from collections.abc import Callable
from functools import cache

from .regions import DATA, regions

PUGET_SOUND = "Puget Sound"
# Waters made of others, by the names or the starts of the names of their parts
GROUPS = {
    "everywhere": ("",),
    "washington and oregon shelf": ("Washington shelf", "Oregon shelf"),
    "open ocean": ("Open ocean off ",),
    "salish sea": ("Strait of Georgia", "Strait of Juan de Fuca", "Haro Strait",
                   "Rosario Strait", "San Juan Channel"),
    "san juan islands": ("Haro Strait", "Rosario Strait", "San Juan Channel", "President Channel",
                         "Spieden Channel", "Upright Channel", "Lopez Sound"),
}
# The large areas' ids, as waters; the Columbia's is a box in the open sea
AS_WATER = {
    "all": "everywhere", "offshore": "open ocean", "shelf": "washington and oregon shelf",
    "juandefuca": "strait of juan de fuca", "georgia": "strait of georgia",
    "pugetsound": "puget sound", "hoodcanal": "hood canal",
    "san juans": "san juan islands", "san juan archipelago": "san juan islands",
}
# Islands and towns, with the waters round them (`pnpm run lands:build`)
LANDS_FILE = DATA / "lands.json"
# "The waters around Orcas Island" is the same as "Orcas Island"
ROUND = re.compile(r"^(?:the\s+)?(?:(?:waters?|sea)\s+)?(?:(?:around|round|near|off|by)\s+)?(?:the\s+)?")


# What tells waters of one name apart: "Hale Passage near Carr Inlet"
# (scripts/places/own-names.ts)
APART = " near "


class UnknownWater(Exception):
    """No water has that name"""


@cache
def _names() -> tuple[dict[str, str], dict[str, str]]:
    return ({r["name"].lower(): r["name"] for r in regions()},
            {r["basin"].lower(): r["basin"] for r in regions() if "basin" in r})


@cache
def namesakes() -> dict[str, list[str]]:
    """The names that several waters share, and those waters' own names"""
    shared = {}
    for region in regions():
        name, apart, _ = region["name"].partition(APART)
        if apart:
            shared.setdefault(name.lower(), []).append(region["name"])
    return shared


@cache
def lands() -> dict[str, dict]:
    """The places on land by the sea, by their names in lower case. They are no
    waters: what is meant is the water round them"""
    return {land["name"].lower(): land for land in json.loads(LANDS_FILE.read_text())}


@cache
def _land_name():
    names = sorted((name for name, land in lands().items() if not land.get("quiet")),
                   key=len, reverse=True)
    return re.compile(rf"\b({'|'.join(map(re.escape, names))})\b", re.IGNORECASE)


def lands_in(text) -> list[str]:
    """The places on land that a text names, where no water's name has them:
    "Vancouver Island shelf" is not Vancouver Island"""
    return list(dict.fromkeys(lands()[name.lower()]["name"]
                              for name in _land_name().findall(_any_name().sub(" ", text))))


def waters_round(land) -> list[str]:
    """The names of the waters round a place on land, the nearest to it first"""
    names = {region["id"]: region["name"] for region in regions()}
    return [names[i] for i in land["waters"] if i in names]


def find_land(name) -> dict | None:
    """The place on land of that name; "Orcas" will do for Orcas Island"""
    whole = str(name).strip().lower()
    asked = ROUND.sub("", whole)
    return lands().get(whole) or lands().get(asked) or lands().get(f"{asked} island")


def find_water(name) -> tuple[str, Callable[[dict | None], bool]]:
    """The name as the map has it, and whether a region (or None) is in that
    water"""
    named, basins = _names()
    asked = str(name).strip().lower()
    asked = AS_WATER.get(asked, asked)
    # "All of the Salish Sea" is Puget Sound too
    if asked in GROUPS:
        with_sound = asked == "salish sea"
        return asked.title(), lambda region: bool(region) and (
            region["name"].startswith(GROUPS[asked]) or (with_sound and "basin" in region))
    if asked in basins:
        return basins[asked], lambda region: (
            bool(region) and region.get("basin") == basins[asked])
    if asked in named:
        return named[asked], lambda region: bool(region) and region["name"] == named[asked]
    if asked == PUGET_SOUND.lower():
        return PUGET_SOUND, lambda region: bool(region) and "basin" in region
    if asked in namesakes():
        raise UnknownWater(
            f"several waters are called that: {'; '.join(namesakes()[asked])}. Use one of these "
            "names if the conversation tells which is meant, or else ask_reader")
    if land := find_land(asked):
        ids = frozenset(land["waters"])
        return land["name"], lambda region: bool(region) and region["id"] in ids
    bare = ROUND.sub("", asked)
    if bare != asked and bare:
        return find_water(bare)
    close = sorted(n for low, n in {**named, **basins, **{
        low: land["name"] for low, land in lands().items()}}.items() if asked and asked in low)[:10]
    raise UnknownWater(f"no water is called that; similar: {', '.join(close) or 'none'}")


def numbers_of(name) -> tuple[str, frozenset[int]]:
    """The water's name, and its regions' numbers in regions(), from 1"""
    found, is_in = find_water(name)
    return found, frozenset(i for i, region in enumerate(regions(), 1) if is_in(region))


def all_waters() -> list[str]:
    """Every name of water that can be asked about, the groups and basins first"""
    named, basins = _names()
    return list(dict.fromkeys(
        [group.title() for group in GROUPS] + [PUGET_SOUND, *basins.values()] +
        [name for low, name in named.items() if low not in basins]))


@cache
def _any_name():
    # The longest first: "Hood Canal" is not to be found in "Inner Hood Canal"
    names = sorted([*all_waters(), *(own[0].partition(APART)[0] for own in
                                     namesakes().values())], key=len, reverse=True)
    return re.compile(rf"\b({'|'.join(map(re.escape, names))})\b", re.IGNORECASE)


def named_in(text, meant=None) -> list[str]:
    """The waters that a text names, as the map has them. A name that several
    share stays as it is, unless it is known which is `meant`"""
    return list(dict.fromkeys(
        found if found.lower() in namesakes() else find_water(found)[0]
        for name in _any_name().findall(text) for found in [which(name, meant or {})]))


def meant_in(texts) -> dict[str, str]:
    """Which one a shared name means in a conversation: the one that was last
    named in full. Nothing for a name of which several were named at once,
    such as when the reader was asked which"""
    meant = {}
    for text in texts:
        found = {}
        for name in named_in(text):
            shared, apart, _ = name.partition(APART)
            if apart:
                found.setdefault(shared.lower(), set()).add(name)
        for shared, own in found.items():
            if len(own) == 1:
                [meant[shared]] = own
            else:
                meant.pop(shared, None)
    return meant


def which(asked, meant):
    """What was asked for, a name, several with + between them or a list, with
    shared names made those of the waters that are meant"""
    if isinstance(asked, list):
        return [which(one, meant) for one in asked]
    if not isinstance(asked, str) or not meant:
        return asked
    return "+".join(meant.get(part.strip().lower(), part) for part in asked.split("+"))
