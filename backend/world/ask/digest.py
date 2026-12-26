"""The latest forecast summed up for every water and every place on land by the
sea, as the pipeline wrote it (oceanpipe/digest.py)."""

from functools import lru_cache

from .ocean import fetch_json


@lru_cache(maxsize=2)
def _of(day) -> dict:
    return fetch_json(f"forecast/{day}/digest.json")


def read(manifest) -> dict:
    return _of(manifest["date"])
