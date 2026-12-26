"""The gridded data, averaged over a named water: the latest forecast, and the
2013-2024 hindcast's maps and daily series. A water is given as the places of
its regions in regions(), counted from 1 (tools._water)."""

import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime, timedelta
from functools import cache, lru_cache
from threading import Lock

import numpy as np
from django.utils import timezone

from .ocean import decode_table, fetch_bytes, fetch_json, read_json
from .regions import model_cells, regions

# Files fetched at the same time
WORKERS = 6
# Of a water's daily series: a tile is 64 x 64 cells
MAX_TILES = 8


@cache
def grid():
    """Latitude, longitude and area (km²) of the cells that are in a water,
    their places in the grid, and the water each is in"""
    axes = read_json("grid.json")
    lat, lon = np.array(axes["lat"]), np.array(axes["lon"])
    water = model_cells()
    if water.size != lat.size * lon.size:
        raise ValueError("the ocean grid has changed: run `pnpm run waters:build`")
    cells = np.flatnonzero(water)
    row, col = np.divmod(cells, lon.size)
    area = (np.gradient(lat)[row] * 111.2) * (
        np.gradient(lon)[col] * 111.2 * np.cos(np.radians(lat[row])))
    return {"lat": lat[row], "lon": lon[col], "row": row, "col": col, "area": area,
            "cells": cells, "water": water[cells], "axes": (lat, lon),
            "shape": (lat.size, lon.size)}


def cells_in(values) -> np.ndarray:
    """Which of grid()'s cells are in a water"""
    return np.isin(grid()["water"], list(values))


def cell_sizes(inside) -> np.ndarray:
    """How many metres across each of a water's cells is: they are smallest in
    Puget Sound and wider toward the open ocean"""
    g = grid()
    lat, lon = g["axes"]
    north_south = np.gradient(lat)[g["row"][inside]] * 111_200
    east_west = (np.gradient(lon)[g["col"][inside]] * 111_200
                 * np.cos(np.radians(g["lat"][inside])))
    return np.sqrt(north_south * east_west)


@cache
def depths() -> np.ndarray:
    """How deep the model's sea is in each of grid()'s cells, m. Stored in one
    byte each, so to about 3%"""
    found = read_json("hypoxia/manifest.json")["depth"]
    data = np.frombuffer(fetch_bytes(f"hypoxia/{found['file']}"), np.uint8)
    return decode_table(found["encoding"])[data[grid()["cells"]]]


def deepest(inside) -> tuple[float, float, float] | None:
    """Latitude, longitude and depth of a water's deepest cell"""
    g, depth = grid(), depths()
    at = np.flatnonzero(inside & np.isfinite(depth))
    if not at.size:
        return None
    cell = at[np.argmax(depth[at])]
    return round(float(g["lat"][cell]), 4), round(float(g["lon"][cell]), 4), float(depth[cell])


# ------------------------------------------------------------------ forecast

# How long a forecast is the latest without looking again
LATEST_SECONDS = 300
_newest: dict = {}
# Tools look things up side by side
_looking = Lock()


def latest() -> dict:
    """The manifest of the newest forecast. For an hour after there is a new
    one, storage still gives the old one now and then: never go back to it, or
    one answer would be about both."""
    with _looking:
        if not _newest or time.monotonic() > _newest["until"]:
            path = fetch_json("forecast/latest.json")["manifest"]
            _newest.update(path=max(path, _newest.get("path", "")),
                           until=time.monotonic() + LATEST_SECONDS)
        path = _newest["path"]
    return read_json("forecast/" + path)


@lru_cache(maxsize=24)
def _frame(day, variable, level, step):
    return np.frombuffer(
        fetch_bytes(f"forecast/{day}/full/{variable}/{level}/{step:02}.bin.gz"), np.uint8)


def forecast_steps(manifest, variable, level) -> list[datetime]:
    start = datetime.fromisoformat(manifest["start"]).astimezone(UTC)
    hours = manifest["regions"]["full"]["series"][variable][level]["hours"]
    return [start + timedelta(hours=h) for h in hours]


def step_now(times) -> int:
    """The last step that has begun"""
    now = timezone.now()
    return max((i for i, t in enumerate(times) if t <= now), default=0)


def forecast_field(manifest, variable, level, step) -> np.ndarray:
    """The values at grid()'s cells; NaN where the sea is not that deep"""
    table = decode_table(manifest["variables"][variable]["encoding"])
    return table[_frame(manifest["date"], variable, level, step)[grid()["cells"]]]


def forecast_fields(manifest, variable, level, steps) -> list[np.ndarray]:
    with ThreadPoolExecutor(WORKERS) as pool:
        return list(pool.map(lambda s: forecast_field(manifest, variable, level, s), steps))


def section_steps(manifest) -> list[datetime]:
    """When the depths for cross-sections are there"""
    start = datetime.fromisoformat(manifest["start"]).astimezone(UTC)
    return [start + timedelta(hours=h)
            for h in manifest["regions"]["full"]["sections"]["hours"]]


def section_frames(manifest, variable, levels, step) -> list[np.ndarray]:
    """The whole maps, still in bytes, of a step of section_steps(). A surface
    that is hourly has steps of its own"""
    at = section_steps(manifest)[step]
    series = manifest["regions"]["full"]["series"][variable]

    def frame(level):
        own = forecast_steps(manifest, variable, level).index(at) if level in series else step
        return _frame(manifest["date"], variable, level, own)

    with ThreadPoolExecutor(WORKERS) as pool:
        return list(pool.map(frame, levels))


def mean(field, inside) -> float | None:
    valid = inside & np.isfinite(field)
    return float(np.average(field[valid], weights=grid()["area"][valid])) if valid.any() else None


def means_by_water(field) -> np.ndarray:
    """The mean of a field over every water, by its number"""
    g = grid()
    valid = np.isfinite(field)
    size = len(regions()) + 1
    total = np.bincount(g["water"][valid], (field * g["area"])[valid], size)
    area = np.bincount(g["water"][valid], g["area"][valid], size)
    with np.errstate(invalid="ignore"):
        return total / area


# ------------------------------------------------------------------ hindcast

def _signed_sqrt_table(encoding):
    """As oceanpipe.currents.decode"""
    s = (np.arange(256) - encoding["zero"]) / encoding["zero"]
    values = s * np.abs(s) * encoding["max"]
    values[encoding["noData"]] = np.nan
    return values


def _sums(field):
    g = grid()
    valid = np.isfinite(field)
    size = len(regions()) + 1
    return (np.bincount(g["water"][valid], (field * g["area"])[valid], size),
            np.bincount(g["water"][valid], g["area"][valid], size))


LAYERS = {"sst-anomaly": "anomaly", "hypoxia": "oxygen", "bloom": "start"}


@cache
def _maps(dataset, number) -> np.ndarray:
    """For every map in one of a dataset's yearly files, the sum over each
    water's cells and their area: (maps, parts, sum or area, waters). Every
    water at once, so that a file is only read the first time."""
    manifest = read_json(f"{dataset}/manifest.json")
    cells, size = grid()["cells"], model_cells().size
    if dataset == "currents":
        table = _signed_sqrt_table(manifest["encoding"])
        data = np.frombuffer(fetch_bytes(f"currents/{manifest['files'][number]}"), np.uint8)
        frames = []
        for east, north in data.reshape(-1, 2, size):
            east, north = table[east[cells]], table[north[cells]]
            frames.append([_sums(part) for part in (np.hypot(east, north), east, north)])
        return np.array(frames)
    layer = manifest[LAYERS[dataset]]
    table = decode_table(layer["encoding"])
    if dataset == "bloom":
        table[manifest["noBloom"]] = np.nan
    data = np.frombuffer(fetch_bytes(f"{dataset}/{layer['files'][number]}"), np.uint8)
    return np.array([[_sums(table[frame[cells]])] for frame in data.reshape(-1, size)])


def map_means(dataset, values, number=None) -> np.ndarray:
    """The mean over a water of each map of a dataset, or of its file for one
    year, by part: the currents have three (speed, eastward, northward), the
    others one"""
    manifest = read_json(f"{dataset}/manifest.json")
    files = manifest["files"] if dataset == "currents" else manifest[LAYERS[dataset]]["files"]
    numbers = range(len(files)) if number is None else [number]
    with ThreadPoolExecutor(WORKERS) as pool:
        maps = np.concatenate(list(pool.map(lambda i: _maps(dataset, i), numbers)))
    chosen = maps[:, :, :, list(values)].sum(axis=3)
    with np.errstate(invalid="ignore", divide="ignore"):
        return chosen[:, :, 0] / chosen[:, :, 1]


@cache
def normal_temperature() -> list[np.ndarray]:
    """Surface temperature of each calendar month, at grid()'s cells"""
    layer = read_json("sst-anomaly/manifest.json")["climatology"]
    data = np.frombuffer(fetch_bytes(f"sst-anomaly/{layer['file']}"), np.uint8)
    table = decode_table(layer["encoding"])
    return [table[frame[grid()["cells"]]] for frame in data.reshape(12, -1)]


@lru_cache(maxsize=64)
def daily(variable, values: frozenset) -> tuple[date, np.ndarray]:
    """The first day, and a water's surface mean on every day from then on.
    The series are of blocks of 8 x 8 cells (about 4 km), which take in some
    of the waters around a small one."""
    manifest = read_json("surface/manifest.json")
    series, days = manifest["series"], manifest["dayCount"]
    g = grid()
    inside = cells_in(values)
    blocks = np.stack([g["row"][inside], g["col"][inside]]) // series["blockSize"]
    side = series["tileSize"]
    tiles: dict[tuple, dict] = {}
    for (row, col), count in zip(*np.unique(blocks.T, axis=0, return_counts=True)):
        tile = tiles.setdefault((int(row) // side, int(col) // side), {})
        tile[(int(row) % side) * side + int(col) % side] = int(count)
    largest = sorted(tiles.items(), key=lambda t: -sum(t[1].values()))[:MAX_TILES]
    table = decode_table(manifest["variables"][variable]["encoding"])

    def read(tile):
        (ty, tx), wanted = tile
        path = series["path"].replace("{var}", variable).replace(
            "{ty}", str(ty)).replace("{tx}", str(tx))
        data = np.frombuffer(fetch_bytes(f"surface/{path}"), np.uint8).reshape(-1, days)
        if series["delta"]:
            data = np.cumsum(data, axis=1, dtype=np.uint8)
        found = table[data[list(wanted)]]
        weight = np.array(list(wanted.values()))[:, None] * np.isfinite(found)
        return np.nansum(found * weight, axis=0), weight.sum(axis=0)

    with ThreadPoolExecutor(WORKERS) as pool:
        parts = list(pool.map(read, largest))
    if not parts:
        return date.fromisoformat(manifest["start"]), np.full(days, np.nan)
    with np.errstate(invalid="ignore", divide="ignore"):
        return (date.fromisoformat(manifest["start"]),
                sum(total for total, _ in parts) / sum(weight for _, weight in parts))


@cache
def section(section_id, variable):
    """Monthly means along a line of stations: the section's description, the
    depth of each station's layers (stations, layers), and the values (months,
    stations, layers), all from the sea floor up"""
    manifest = read_json("sections/manifest.json")
    found = next(s for s in manifest["sections"] if s["id"] == section_id)
    shape = (found["stationCount"], manifest["layers"])
    depths = np.frombuffer(fetch_bytes(f"sections/{found['depths']}"), "<f4").reshape(shape)
    # Low bytes, then high bytes (oceanpipe.sections.shuffle16)
    raw = np.frombuffer(fetch_bytes(f"sections/{found['files'][variable]}"), np.uint8)
    low, high = raw.reshape(2, -1).astype(np.uint16)
    q = low | high << 8
    encoding = manifest["variables"][variable]["encoding"]
    values = np.where(q == 65535, np.nan, encoding["min"] + q / 65534 * (
        encoding["max"] - encoding["min"]))
    return found, depths, values.reshape(-1, *shape)[:manifest["monthCount"]]
