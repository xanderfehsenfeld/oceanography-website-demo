"""The latest forecast summed up for every named water, as the pipeline wrote
it (oceanpipe/digest.py). It may be missing: then things are looked up one by
one."""

from functools import lru_cache

import requests

from .ocean import fetch_json


@lru_cache(maxsize=2)
def _of(day) -> dict:
    return fetch_json(f"forecast/{day}/digest.json")


def read(manifest) -> dict | None:
    try:
        return _of(manifest["date"])
    except requests.RequestException:
        return None


def of_water(manifest, name) -> dict | None:
    """A water's part, by the name find_water() gives it"""
    found = read(manifest)
    return found["waters"].get(name) if found else None
