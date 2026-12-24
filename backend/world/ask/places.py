"""The site's place names (world/data/places.json, written with the
website's own list by `pnpm run places:build`)."""

import json
from functools import cache
from math import asin, cos, radians, sin, sqrt
from pathlib import Path

PLACES_FILE = Path(__file__).resolve().parent.parent / "data" / "places.json"

@cache
def places() -> list[dict]:
    return json.loads(PLACES_FILE.read_text())


def km_between(lat1, lon1, lat2, lon2) -> float:
    a = (sin(radians(lat2 - lat1) / 2) ** 2
         + cos(radians(lat1)) * cos(radians(lat2)) * sin(radians(lon2 - lon1) / 2) ** 2)
    return 2 * 6371 * asin(sqrt(a))


def find(name: str) -> list[dict]:
    words = name.lower().split()
    found = [p for p in places() if all(w in p["name"].lower() for w in words)]
    return sorted(found, key=lambda p: len(p["name"]))[:8]
