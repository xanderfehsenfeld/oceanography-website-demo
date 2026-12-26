"""What the latest forecast says about every named water, worked out once so
that the website's assistant can answer about any of them at once
(world/ask/tools.py, `water_report`).

  forecast/<YYYY-MM-DD>/digest.json

For each water that can be asked about (world/ask/waters.py: about 1,200 bays
and straits, Puget Sound's basins, and groups such as the Salish Sea) and for
the waters round each island and town by the sea (world/data/lands.json):

  - the mean of each variable at each level on each of the three days, and
    where at the surface it is highest and lowest;
  - its sea level, hour by hour;
  - how much of it is low in oxygen at the bottom, or corrosive;
  - how much of it river plumes cover, and whose;
  - where the surface ranks among the same time of year in 2013-2024
    (outlook.py), for the variables and waters where the forecast's model can
    be compared with the hindcast's.

`notable` lists what stands out, over all waters. No language model is
involved: every number is from the forecast.

The forecast step runs this; by hand, for the published forecast:

  uv run --group pipeline python -m oceanpipe.digest --out /tmp/digest.json
"""

from __future__ import annotations

import argparse
import datetime as dt
import gzip
import json
import math
import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

from world.ask.fields import grid
from world.ask.ocean import decode_table, fetch_bytes, fetch_json
from world.ask.plumes import find_plumes
from world.ask.regions import regions
from world.ask.waters import GROUPS, all_waters, lands, numbers_of

from .common import OUT_DIR, write_json
from .outlook import COMPARABLE, calendar_day, in_window, rank

DAYS = 3
# Only waters this large are listed as notable
NOTABLE_KM2 = 10
HYPOXIC = 62.5  # mmol/m³: 2 mg/L
CORROSIVE = 1  # aragonite saturation
# Percentiles beyond which a day is unusual for the time of year
UNUSUAL = (5, 95)
WORKERS = 8

Read = Callable[[str], bytes]


def local(folder: Path) -> Read:
    """Reads the pipeline's own files, and unpacks them"""
    def read(path: str) -> bytes:
        data = (folder / path).read_bytes()
        return gzip.decompress(data) if data[:2] == b"\x1f\x8b" else data
    return read


# --------------------------------------------------------------------- waters


class Waters:
    """Means over many waters at once: `cells[w]` are the places in grid()
    of a water's cells"""

    def __init__(self, names: list[str]):
        g = grid()
        self.names, self.cells, self.numbers = [], [], []
        for name in names:
            _, numbers = numbers_of(name)
            cells = np.flatnonzero(np.isin(g["water"], list(numbers)))
            if cells.size:
                self.names.append(name)
                self.cells.append(cells)
                self.numbers.append(numbers)
        self.area = [float(g["area"][cells].sum()) for cells in self.cells]
        # Every region's sums, which a water's are made of
        self.size = len(regions()) + 1
        self.member = np.zeros((len(self.names), self.size))
        for w, numbers in enumerate(self.numbers):
            self.member[w, list(numbers)] = 1

    def share(self, field: np.ndarray) -> np.ndarray:
        """Each water's area-weighted mean of a field; NaN where it has none"""
        g = grid()
        valid = np.isfinite(field)
        total = np.bincount(g["water"][valid], (field * g["area"])[valid], self.size)
        area = np.bincount(g["water"][valid], g["area"][valid], self.size)
        with np.errstate(invalid="ignore", divide="ignore"):
            return (self.member @ total) / (self.member @ area)


# ------------------------------------------------------------------- forecast


class Forecast:
    def __init__(self, manifest: dict, read: Read):
        self.manifest, self.read = manifest, read
        self.series = manifest["regions"]["full"]["series"]

    def frame(self, var: str, level: str, step: int) -> np.ndarray:
        path = (self.manifest["path"].replace("{region}", "full").replace("{var}", var)
                .replace("{level}", level).replace("{step}", f"{step:02d}"))
        table = decode_table(self.manifest["variables"][var]["encoding"])
        return table[np.frombuffer(self.read(path), np.uint8)[grid()["cells"]]]

    def frames(self, var: str, level: str) -> tuple[list[float], list[np.ndarray]]:
        hours = self.series[var][level]["hours"]
        with ThreadPoolExecutor(WORKERS) as pool:
            return hours, list(pool.map(lambda s: self.frame(var, level, s), range(len(hours))))


def day_means(hours: list[float], frames: list[np.ndarray]) -> list[np.ndarray]:
    """Each forecast day's mean field, for the days there are frames of"""
    h = np.asarray(hours)
    return [np.mean([frames[i] for i in chosen], axis=0) for day in range(DAYS)
            if (chosen := np.flatnonzero((h >= 24 * day) & (h < 24 * (day + 1)))).size]


def rounded(values, digits: int = 2) -> list[float | None]:
    return [round(float(v), digits) if math.isfinite(v) else None for v in values]


# ---------------------------------------------------------------- usual or not


def usual_samples(waters: Waters, var: str, date: dt.date, read: Read, manifest: dict):
    """Each water's daily surface means in 2013-2024 within 15 days of a
    date's place in the year: (waters, days). From `surface series`' blocks
    of 8 x 8 cells, so a narrow water takes in some of those beside it."""
    series, days = manifest["series"], manifest["dayCount"]
    first = dt.date.fromisoformat(manifest["start"])
    place = np.array([calendar_day(first + dt.timedelta(days=i)) for i in range(days)])
    keep = np.flatnonzero(in_window(place, calendar_day(date)))
    rows, cols, side = series["blockRows"], series["blockCols"], series["tileSize"]
    table = decode_table(manifest["variables"][var]["encoding"])
    blocks = np.full((rows, cols, keep.size), np.nan)

    def tile(at):
        ty, tx = at
        path = (series["path"].replace("{var}", var)
                .replace("{ty}", str(ty)).replace("{tx}", str(tx)))
        try:
            raw = np.frombuffer(read(path), np.uint8).reshape(side, side, days)
        except Exception as error:
            if "404" in str(error) or isinstance(error, FileNotFoundError):
                return  # all land
            raise
        if series["delta"]:
            raw = np.cumsum(raw, axis=-1, dtype=np.uint8)
        part = blocks[ty * side:(ty + 1) * side, tx * side:(tx + 1) * side]
        part[:] = table[raw[:part.shape[0], :part.shape[1], keep]]

    with ThreadPoolExecutor(WORKERS) as pool:
        list(pool.map(tile, [(ty, tx) for ty in range(-(-rows // side))
                             for tx in range(-(-cols // side))]))
    g = grid()
    block = (g["row"] // series["blockSize"]) * cols + g["col"] // series["blockSize"]
    flat = blocks.reshape(-1, keep.size)
    out = np.full((len(waters.names), keep.size), np.nan)
    for w, cells in enumerate(waters.cells):
        which, count = np.unique(block[cells], return_counts=True)
        weight = count[:, None] * np.isfinite(flat[which])
        with np.errstate(invalid="ignore", divide="ignore"):
            out[w] = np.nansum(flat[which] * count[:, None], axis=0) / weight.sum(axis=0)
    return out


def is_comparable(var: str, numbers: frozenset[int]) -> bool:
    """outlook.COMPARABLE for a water: not where the two models disagree"""
    rule = COMPARABLE.get(var, False)
    if isinstance(rule, bool):
        return rule
    if rule["except"] == "pugetsound":
        return not any("basin" in regions()[i - 1] for i in numbers)
    return not any(regions()[i - 1]["name"].startswith("Open ocean") for i in numbers)


# ---------------------------------------------------------------------- build


def build(manifest: dict, read: Read, read_surface: Read, surface: dict,
          names: list[str] | None = None) -> dict:
    """`read` gives a file of the forecast's folder, `read_surface` one of
    the hindcast's, whose manifest is `surface`"""
    started = time.time()
    g = grid()
    forecast = Forecast(manifest, read)
    waters = Waters(names or [*all_waters(), *(land["name"] for land in lands().values())])
    first = dt.datetime.fromisoformat(manifest["start"])
    out: dict[str, dict] = {
        name: {"km2": round(area, 1), "cells": int(cells.size), "days": {}}
        for name, area, cells in zip(waters.names, waters.area, waters.cells)}

    for var, levels in forecast.series.items():
        for level in levels:
            hours, frames = forecast.frames(var, level)
            if var == "zeta":
                tide = np.array([waters.share(frame) for frame in frames]).T
                for name, values in zip(waters.names, tide):
                    out[name]["sea_level_m"] = rounded(values)
                continue
            fields = day_means(hours, frames)
            means = np.array([waters.share(field) for field in fields]).T
            for name, values in zip(waters.names, means):
                if np.isfinite(values).any():
                    out[name]["days"].setdefault(var, {})[level] = rounded(values)
            if level == "surface":
                for w, cells in enumerate(waters.cells):
                    here = fields[0][cells]
                    if not np.isfinite(here).any():
                        continue
                    ends = {}
                    for word, pick in (("highest", np.nanargmax), ("lowest", np.nanargmin)):
                        cell = cells[pick(here)]
                        ends[word] = [round(float(fields[0][cell]), 2),
                                      round(float(g["lat"][cell]), 3),
                                      round(float(g["lon"][cell]), 3)]
                    out[waters.names[w]].setdefault("today", {})[var] = ends
            for key, chosen, limit in (("hypoxic_percent", ("oxygen", "bottom"), HYPOXIC),
                                       ("corrosive_percent", ("ARAG", "surface"), CORROSIVE)):
                if (var, level) == chosen:
                    below = np.array([waters.share(np.where(
                        np.isfinite(f), (f < limit) * 100.0, np.nan)) for f in fields]).T
                    for name, values in zip(waters.names, below):
                        if np.isfinite(values).any():
                            out[name][key] = rounded(values, 0)
            if (var, level) == ("salt", "surface"):
                add_plumes(out, waters, fields)
        print(f"  digest {var} ({time.time() - started:.0f} s)", flush=True)

    for var in COMPARABLE:
        if COMPARABLE[var] is False or var not in forecast.series:
            continue
        samples = usual_samples(waters, var, first.date(), read_surface, surface)
        for w, name in enumerate(waters.names):
            values = out[name]["days"].get(var, {}).get("surface")
            sample = samples[w][np.isfinite(samples[w])]
            if not values or sample.size < 100 or not is_comparable(var, waters.numbers[w]):
                continue
            out[name].setdefault("usual", {})[var] = {
                "median": round(float(np.median(sample)), 2),
                "middle_80_percent": rounded(np.percentile(sample, [10, 90])),
                "percentile": [None if v is None else round(rank(sample, v)) for v in values]}
    print(f"digest: {len(out)} waters in {time.time() - started:.0f} s", flush=True)
    return {"date": manifest["date"], "start": manifest["start"],
            "waters": out, "notable": notable(out)}


def add_plumes(out: dict, waters: Waters, salt: list[np.ndarray]) -> None:
    """How much of each water each river's plume covers, day by day"""
    area = grid()["area"]
    for day, field in enumerate(salt):
        for plume in find_plumes(field):
            covered = np.zeros(area.size)
            covered[plume["cells"]] = area[plume["cells"]]
            for w, cells in enumerate(waters.cells):
                percent = 100 * covered[cells].sum() / waters.area[w]
                if percent >= 1:
                    found = out[waters.names[w]].setdefault("plumes", {}).setdefault(
                        plume["river"], {"percent": [0] * len(salt), "salinity": None})
                    found["percent"][day] = round(float(percent))
                    if found["salinity"] is None:
                        found["salinity"] = round(plume["salinity"], 1)


def notable(out: dict) -> list[dict]:
    """What stands out, the most unusual first: at most a dozen, and one for
    each variable in a water"""
    found = []
    for name, water in out.items():
        # The groups, and what is round a place on land, are made of waters
        # that are here themselves
        if water["km2"] < NOTABLE_KM2 or name.lower() in GROUPS or name.lower() in lands():
            continue
        for var, usual in water.get("usual", {}).items():
            percentiles = [p for p in usual["percentile"] if p is not None]
            if not percentiles:
                continue
            p = max(percentiles, key=lambda p: abs(p - 50))
            if not UNUSUAL[0] < p < UNUSUAL[1]:
                found.append((abs(p - 50) + min(water["km2"], 5000) / 1000, {
                    "water": name, "variable": var, "percentile_for_the_season": p,
                    "forecast": water["days"][var]["surface"], "usual": usual["median"]}))
        low = [p for p in water.get("hypoxic_percent", []) if p]
        if low and max(low) >= 20:
            found.append((40 + max(low) / 10, {
                "water": name, "what": "low oxygen at the sea floor (hypoxic)",
                "percent_of_it": max(low)}))
    found.sort(key=lambda item: -item[0])
    # No more than four of a kind, so that one warm day is not the whole list
    kinds: dict[str, int] = {}
    chosen = []
    for _, item in found:
        kind = item.get("variable") or item["what"]
        if kinds.get(kind, 0) < 4 and len(chosen) < 12:
            kinds[kind] = kinds.get(kind, 0) + 1
            chosen.append(item)
    return chosen


def write(folder: Path) -> None:
    """The digest of a forecast that the forecast step has just written"""
    manifest = json.loads((folder / "manifest.json").read_text())
    surface = OUT_DIR / "surface"
    write_json(folder / "digest.json", build(
        manifest, local(folder), local(surface),
        json.loads((surface / "manifest.json").read_text())))


def main() -> None:
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()
    latest = fetch_json("forecast/latest.json")
    manifest = fetch_json("forecast/" + latest["manifest"])
    write_json(args.out, build(
        manifest, lambda path: fetch_bytes(f"forecast/{latest['date']}/{path}"),
        lambda path: fetch_bytes(f"surface/{path}"), fetch_json("surface/manifest.json")))


if __name__ == "__main__":
    main()
