"""River plumes in the latest forecast: patches of surface water that are much
fresher than the water around them, each put down to a river.

LiveOcean has no tracer for each river's water, so this is an estimate from
place alone: a patch that reaches a river's mouth, as far as that river is the
nearest one by water.

The pipeline uses this too (oceanpipe/digest.py), where there may be no GDAL:
what needs it is in outlines.py."""

import heapq
import math
from functools import cache, lru_cache

import numpy as np

from .fields import forecast_field, forecast_steps, grid, latest, step_now
from .rivers import RIVERS

# Fresher than this it is the river itself, which the model holds the last
# kilometres of
RIVER_WATER = 2
# How much fresher than its surroundings a plume is, psu
FRESHER = 2
# The surroundings: this percentile of the salinity within reach of the river
USUAL_PERCENTILE = 80
# How far a river's water is looked for, by water. The two great ones further.
REACH_KM = 40
LONG_REACH_KM = {"Columbia River": 150, "Fraser River": 80}
# The model's shore is not the map's: how far off a river's mouth may be, and
# how far from there its plume may begin
MOUTH_KM = 4
START_KM = 5
MIN_AREA_KM2 = 2
COMPASS = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"]


@cache
def _neighbours():
    """For each cell of grid(), the cells next to it (-1 for none) and how far"""
    g = grid()
    rows, cols = g["shape"]
    index = np.full((rows + 2, cols + 2), -1, np.int32)
    index[g["row"] + 1, g["col"] + 1] = np.arange(g["cells"].size)
    around, km = [], []
    for dr, dc in ((0, 1), (1, 1), (1, 0), (1, -1), (0, -1), (-1, -1), (-1, 0), (-1, 1)):
        other = index[g["row"] + 1 + dr, g["col"] + 1 + dc]
        east = (g["lon"][other] - g["lon"]) * np.cos(np.radians(g["lat"]))
        around.append(other)
        km.append(111.2 * np.hypot(east, g["lat"][other] - g["lat"]))
    return np.stack(around, 1), np.stack(km, 1)


@cache
def _nearest_river():
    """The river nearest to each cell by water (-1 where none is in reach),
    and its distance in km"""
    g = grid()
    around, step_km = _neighbours()
    nearest = np.full(g["cells"].size, -1)
    distance = np.full(g["cells"].size, np.inf)
    queue = []
    for i, (_, lat, lon) in enumerate(RIVERS):
        km = 111.2 * np.hypot((g["lon"] - lon) * math.cos(math.radians(lat)), g["lat"] - lat)
        cell = int(km.argmin())
        if km[cell] <= MOUTH_KM and km[cell] < distance[cell]:
            distance[cell], nearest[cell] = km[cell], i
            queue.append((float(km[cell]), cell, i))
    heapq.heapify(queue)
    while queue:
        so_far, cell, river = heapq.heappop(queue)
        if so_far > distance[cell]:
            continue
        reach = LONG_REACH_KM.get(RIVERS[river][0], REACH_KM)
        for other, km in zip(around[cell].tolist(), step_km[cell].tolist()):
            if other >= 0 and so_far + km < min(distance[other], reach):
                distance[other], nearest[other] = so_far + km, river
                heapq.heappush(queue, (so_far + km, other, river))
    return nearest, distance


def rivers_near(inside, most=6) -> list[dict]:
    """The rivers whose mouths are nearest by water to a part of the sea (True
    for each of its cells in grid()), the nearest first. Only rivers that are
    the nearest one to some of it: not the one beyond the next bay."""
    nearest, distance = _nearest_river()
    found = []
    for i, (name, lat, lon) in enumerate(RIVERS):
        cells = inside & (nearest == i)
        if cells.any():
            found.append({"river": name, "km_by_water": round(float(distance[cells].min())),
                          "lat": lat, "lon": lon})
    return sorted(found, key=lambda river: river["km_by_water"])[:most]


def find_plumes(salt) -> list[dict]:
    """The plumes in a surface salinity field, the largest first. `cells` are
    places in grid()."""
    g = grid()
    around, _ = _neighbours()
    nearest, distance = _nearest_river()
    plumes = []
    owner = np.full(salt.size, -1)
    for river, (name, lat, lon) in enumerate(RIVERS):
        near = (nearest == river) & np.isfinite(salt)
        if not near.any():
            continue
        usual = float(np.percentile(salt[near], USUAL_PERCENTILE))
        fresh = near & (salt < usual - FRESHER)
        stack = np.flatnonzero(fresh & (distance <= START_KM)).tolist()
        seen = set(stack)
        while stack:
            for other in around[stack.pop()].tolist():
                if other >= 0 and fresh[other] and other not in seen:
                    seen.add(other)
                    stack.append(other)
        cells = np.fromiter(seen, int, len(seen))
        cells = cells[salt[cells] >= RIVER_WATER]
        area = float(g["area"][cells].sum())
        if area < MIN_AREA_KM2:
            continue
        owner[cells] = river
        middle = np.average(np.stack([g["lat"][cells], g["lon"][cells]]), axis=1,
                            weights=g["area"][cells])
        angle = math.degrees(math.atan2(
            (middle[1] - lon) * math.cos(math.radians(lat)), middle[0] - lat))
        plumes.append({
            "river": name, "index": river, "cells": cells, "area_km2": area,
            "reaches_km": float(distance[cells].max()),
            "lies_to_the": COMPASS[round(angle / 45) % 8],
            "salinity": float(np.average(salt[cells], weights=g["area"][cells])),
            "freshest": float(salt[cells].min()), "surroundings": usual,
            "lat": lat, "lon": lon,
        })
    for plume in plumes:
        others = owner[around[plume["cells"]][around[plume["cells"]] >= 0]]
        plume["joins"] = [RIVERS[i][0] for i in np.unique(others)
                          if i >= 0 and i != plume["index"]]
    return sorted(plumes, key=lambda p: -p["area_km2"])


def now():
    """The forecast, its step that is now, and when that is"""
    manifest = latest()
    times = forecast_steps(manifest, "salt", "surface")
    step = step_now(times)
    return manifest, step, times[step]


@lru_cache(maxsize=2)
def plumes_at(day, step):
    return find_plumes(forecast_field(latest(), "salt", "surface", step))


def plumes_now():
    """When it is for, and the plumes"""
    manifest, step, when = now()
    return when, plumes_at(manifest["date"], step)
