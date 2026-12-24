"""Reading the files the ocean pipeline publishes (oceanpipe/README.md), and
the hindcast's area averages."""

import gzip
import math
import os
from datetime import date, timedelta
from functools import cache

import numpy as np
import requests
from requests.adapters import HTTPAdapter

BASE = os.environ.get(
    "OCEAN_DATA_BASE",
    "https://storage.googleapis.com/oceanography-gis-ocean-data/ocean")
TIMEOUT_SECONDS = 10
NO_DATA = 255
# Keeps its connections open: a new one for every file takes longer than the file
SESSION = requests.Session()
SESSION.mount("https://", HTTPAdapter(pool_maxsize=16))


def _get(path):
    response = SESSION.get(f"{BASE}/{path}", timeout=TIMEOUT_SECONDS)
    response.raise_for_status()
    return response


def fetch_bytes(path) -> bytes:
    data = _get(path).content
    return gzip.decompress(data) if data[:2] == b"\x1f\x8b" else data


def decode_table(encoding) -> np.ndarray:
    """The value of each byte: as oceanpipe.common.Encoding.decode"""
    log = encoding["scale"] == "log1p"
    lo, hi = (math.log1p(v) if log else v for v in (encoding["min"], encoding["max"]))
    values = lo + np.arange(256) / 254 * (hi - lo)
    if log:
        values = np.expm1(values)
    values[NO_DATA] = np.nan
    return values


def fetch_json(path) -> dict:
    return _get(path).json()


# For files that never change once written
read_json = cache(fetch_json)


@cache
def daily_series(variable) -> tuple[date, dict[str, list[float]]]:
    """The first day, and each region's daily surface means from then on."""
    manifest = read_json("surface/manifest.json")
    series = manifest["regionSeries"]
    data = np.frombuffer(fetch_bytes("surface/" + series["path"].replace("{var}", variable)),
                         np.uint8)
    values = decode_table(manifest["variables"][variable]["encoding"])[data]
    regions = series["regions"]
    return date.fromisoformat(manifest["start"]), {
        region: values[i::len(regions)].tolist() for i, region in enumerate(regions)}


def grouped(first: date, values, start: date, end: date, group_by) -> list[dict]:
    """Daily values from `first` on, by day, month or year"""
    key = {
        "day": lambda d: d.isoformat(),
        "month": lambda d: f"{d:%Y-%m}",
        "year": lambda d: f"{d:%Y}",
        "calendar_month": lambda d: f"{d:%m}",
    }[group_by]
    groups: dict[str, list[float]] = {}
    for i, value in enumerate(values):
        day = first + timedelta(days=i)
        if start <= day <= end and not math.isnan(value):
            groups.setdefault(key(day), []).append(value)
    return [
        {"period": period, "mean": round(sum(v) / len(v), 2),
         "min": round(min(v), 2), "max": round(max(v), 2), "days": len(v)}
        for period, v in sorted(groups.items())
    ]
