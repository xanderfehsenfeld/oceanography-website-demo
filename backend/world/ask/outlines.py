"""The river plumes as smooth outlines, for the map"""

from functools import lru_cache

import numpy as np
from django.contrib.gis.geos import LinearRing, MultiPolygon, Polygon

from .fields import grid
from .plumes import now, plumes_at

# How far an outline goes over land
INLAND_CELLS = 2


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
    } for plume in plumes_at(day, step)]


def plumes_json() -> dict:
    """The plumes for the map"""
    manifest, step, when = now()
    return {"at": when.isoformat(), "plumes": _outlines(manifest["date"], step)}
