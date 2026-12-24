"""River plumes in the latest forecast: patches of surface water that are much
fresher than the water around them, each put down to a river.

LiveOcean has no tracer for each river's water, so this is an estimate from
place alone: a patch that reaches a river's mouth, as far as that river is the
nearest one by water."""

import heapq
import math
from functools import cache, lru_cache

import numpy as np
from django.contrib.gis.geos import LinearRing, MultiPolygon, Polygon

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
# How far an outline goes over land
INLAND_CELLS = 2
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


def _now():
    manifest = latest()
    times = forecast_steps(manifest, "salt", "surface")
    step = step_now(times)
    return manifest, step, times[step]


@lru_cache(maxsize=2)
def _at(day, step):
    return find_plumes(forecast_field(latest(), "salt", "surface", step))


def plumes_now():
    """When it is for, and the plumes"""
    manifest, step, when = _now()
    return when, _at(manifest["date"], step)


def _edges(places):
    """Where cells begin and end along an axis: half way to the next"""
    middles = (places[1:] + places[:-1]) / 2
    return np.r_[2 * places[0] - middles[0], middles, 2 * places[-1] - middles[-1]]


def _rounded(ring, tolerance):
    """A closed ring without its steps: a line through the middles of its
    sides, its corners cut twice (Chaikin)"""
    points = np.array(ring[:-1])
    points = (points + np.roll(points, -1, axis=0)) / 2
    points = np.array(LinearRing([*points.tolist(), points[0].tolist()])
                      .simplify(tolerance, preserve_topology=True).coords)[:-1]
    for _ in range(2):
        after = np.roll(points, -1, axis=0)
        points = np.stack([0.75 * points + 0.25 * after, 0.25 * points + 0.75 * after],
                          axis=1).reshape(-1, 2)
    return [(round(x, 4), round(y, 4)) for x, y in [*points.tolist(), points[0].tolist()]]


def outline(plume) -> dict:
    """The patch as a smooth GeoJSON MultiPolygon. It goes a little inland, as
    the model's shore is coarser than the map's, which cuts it off."""
    g = grid()
    rows, cols = g["shape"]
    wet = np.zeros((rows + 2, cols + 2), bool)
    wet[g["row"] + 1, g["col"] + 1] = True
    patch = np.zeros_like(wet)
    patch[g["row"][plume["cells"]] + 1, g["col"][plume["cells"]] + 1] = True
    for _ in range(INLAND_CELLS):
        around = np.zeros_like(patch)
        for dr in (-1, 0, 1):
            for dc in (-1, 0, 1):
                around |= np.roll(patch, (dr, dc), (0, 1))
        patch |= around & ~wet
    patch = patch[1:-1, 1:-1]

    # One box for each run of cells along a row, as far fewer to join
    row, col = np.nonzero(patch)
    starts = np.flatnonzero(np.r_[True, (np.diff(row) != 0) | (np.diff(col) != 1)])
    ends = np.r_[starts[1:], row.size] - 1
    south_north, west_east = _edges(g["axes"][0]), _edges(g["axes"][1])
    boxes = MultiPolygon([Polygon.from_bbox(box) for box in zip(
        west_east[col[starts]].tolist(), south_north[row[starts]].tolist(),
        west_east[col[ends] + 1].tolist(), south_north[row[starts] + 1].tolist())])
    joined = boxes.unary_union
    cell = float(np.median(np.diff(south_north)[row]))
    return {"type": "MultiPolygon", "coordinates": [
        [_rounded(ring, cell / 3) for ring in polygon.coords]
        for polygon in ([joined] if joined.geom_type == "Polygon" else joined)]}


@lru_cache(maxsize=2)
def _outlines(day, step):
    return [{
        "river": plume["river"],
        "salinity": round(plume["salinity"], 1),
        "surroundings": round(plume["surroundings"], 1),
        "areaKm2": round(plume["area_km2"]),
        "mouth": [plume["lon"], plume["lat"]],
        "outline": outline(plume),
    } for plume in _at(day, step)]


def plumes_json() -> dict:
    """The plumes for the map"""
    manifest, step, when = _now()
    return {"at": when.isoformat(), "plumes": _outlines(manifest["date"], step)}
