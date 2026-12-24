"""The waters that can be asked about, by name: one the map names, one of
Puget Sound's basins, or a group of them. Free of the database, so that the
pipeline (oceanpipe/digest.py) can use it too."""

import re
from collections.abc import Callable
from functools import cache

from .regions import regions

PUGET_SOUND = "Puget Sound"
# Waters made of others, by the names or the starts of the names of their parts
GROUPS = {
    "everywhere": ("",),
    "washington and oregon shelf": ("Washington shelf", "Oregon shelf"),
    "open ocean": ("Open ocean off ",),
    "salish sea": ("Strait of Georgia", "Strait of Juan de Fuca", "Haro Strait",
                   "Rosario Strait", "San Juan Channel"),
}
# The large areas' ids, as waters; the Columbia's is a box in the open sea
AS_WATER = {
    "all": "everywhere", "offshore": "open ocean", "shelf": "washington and oregon shelf",
    "juandefuca": "strait of juan de fuca", "georgia": "strait of georgia",
    "pugetsound": "puget sound", "hoodcanal": "hood canal",
}


class UnknownWater(Exception):
    """No water has that name"""


@cache
def _names() -> tuple[dict[str, str], dict[str, str]]:
    return ({r["name"].lower(): r["name"] for r in regions()},
            {r["basin"].lower(): r["basin"] for r in regions() if "basin" in r})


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
    close = sorted(n for low, n in {**named, **basins}.items() if asked and asked in low)[:10]
    raise UnknownWater(f"no water is called that; similar: {', '.join(close) or 'none'}")


def numbers_of(name) -> tuple[str, frozenset[int]]:
    """The water's name, and its regions' numbers in regions(), from 1"""
    found, is_in = find_water(name)
    return found, frozenset(i for i, region in enumerate(regions(), 1) if is_in(region))


def all_waters() -> list[str]:
    """Every name that can be asked about, the groups and basins first"""
    named, basins = _names()
    return list(dict.fromkeys(
        [group.title() for group in GROUPS] + [PUGET_SOUND, *basins.values()] +
        [name for low, name in named.items() if low not in basins]))


@cache
def _any_name():
    # The longest first: "Hood Canal" is not to be found in "Inner Hood Canal"
    names = sorted(all_waters(), key=len, reverse=True)
    return re.compile(rf"\b({'|'.join(map(re.escape, names))})\b", re.IGNORECASE)


def named_in(text) -> list[str]:
    """The waters that a text names, as the map has them"""
    return list(dict.fromkeys(find_water(found)[0] for found in _any_name().findall(text)))
