"""Preset regions for area averages. Boxes are deliberately simple (and
labelled approximate on the site); each region is the water cells inside its
box that also meet its depth limits.

TODO: replace these with a defensible source. The boxes and depth limits
were written by hand, without a reference: a rectangle catches neighbouring
water (the Puget Sound box includes Admiralty Inlet and part of Hood Canal),
and the Columbia plume box is fixed although the plume moves with the
seasons. Better: published basin polygons (for example the Salish Sea basin
definitions used in LiveOcean's own analyses), or masks built from the
model's bathymetry and sills. The averages are precomputed, so changing the
regions means re-running `sst_anomaly` and `surface series`."""

from __future__ import annotations

import numpy as np

from .common import Grid

REGIONS = [
    {"id": "all", "label": "Whole map", "box": None},
    {
        "id": "offshore",
        "label": "Open ocean (deeper than 1000 m)",
        "box": {"south": 44.2, "north": 51.8, "west": -127.2, "east": -124.0},
        "minDepth": 1000,
    },
    {
        "id": "shelf",
        "label": "Washington & Oregon shelf",
        "box": {"south": 44.3, "north": 48.3, "west": -125.6, "east": -123.85},
        "minDepth": 10,
        "maxDepth": 200,
    },
    {
        "id": "columbia",
        "label": "Columbia River plume",
        "box": {"south": 45.8, "north": 46.8, "west": -124.6, "east": -124.0},
    },
    {
        "id": "juandefuca",
        "label": "Strait of Juan de Fuca",
        "box": {"south": 48.0, "north": 48.55, "west": -124.7, "east": -123.0},
    },
    {
        "id": "pugetsound",
        "label": "Puget Sound",
        "box": {"south": 47.0, "north": 48.15, "west": -123.2, "east": -122.2},
    },
    {
        "id": "georgia",
        "label": "Strait of Georgia",
        "box": {"south": 48.8, "north": 50.2, "west": -125.3, "east": -122.8},
    },
]


# Hood Canal runs diagonally between Dyes Inlet, Liberty Bay and Case Inlet,
# so no rectangle holds it without catching one of them. This outline
# ([lon, lat] corners) was drawn against the model's own land mask: it holds
# the canal from its mouth (Foulweather Bluff - Tala Point) to Lynch Cove,
# with Dabob Bay, and no other water. Hand-drawn like the boxes above.
HOOD_CANAL = {
    "id": "hoodcanal",
    "label": "Hood Canal",
    "box": {"south": 47.29, "north": 47.935, "west": -123.2, "east": -122.56},
    "polygon": [
        [-122.66, 47.935],
        [-122.585, 47.935],
        [-122.56, 47.86],
        [-122.60, 47.79],
        [-122.67, 47.75],
        [-122.76, 47.65],
        [-122.80, 47.50],
        [-122.85, 47.45],
        [-122.86, 47.40],
        [-122.89, 47.37],
        [-123.0, 47.33],
        [-123.2, 47.29],
        [-123.2, 47.5],
        [-123.0, 47.85],
        [-122.75, 47.88],
    ],
}


def hypoxia_regions() -> list[dict]:
    """The hypoxia tracker's regions: the places where low bottom oxygen is
    watched. Not added to REGIONS, whose averages the other pages have
    already computed."""
    by_id = {r["id"]: r for r in REGIONS}
    return [by_id["all"], by_id["shelf"], HOOD_CANAL, by_id["pugetsound"], by_id["georgia"]]


def points_in_polygon(x: np.ndarray, y: np.ndarray, polygon: list[list[float]]) -> np.ndarray:
    """Even-odd rule: a point is inside if a ray going east from it crosses
    the outline an odd number of times. x and y broadcast together."""
    inside = np.zeros(np.broadcast(x, y).shape, bool)
    for (x0, y0), (x1, y1) in zip(polygon, polygon[1:] + polygon[:1]):
        if y0 == y1:
            continue
        crosses = (y0 > y) != (y1 > y)
        at = x0 + (y - y0) * (x1 - x0) / (y1 - y0)
        inside ^= crosses & (x < at)
    return inside


def region_masks(grid: Grid, regions: list[dict] = REGIONS) -> dict[str, np.ndarray]:
    lat2 = grid.lat[:, None]
    lon2 = grid.lon[None, :]
    masks = {}
    for r in regions:
        m = grid.water.copy()
        if r.get("polygon"):
            m &= points_in_polygon(lon2, lat2, r["polygon"])
        elif r["box"]:
            b = r["box"]
            m &= (lat2 >= b["south"]) & (lat2 <= b["north"]) & (lon2 >= b["west"]) & (lon2 <= b["east"])
        if "minDepth" in r:
            m &= grid.depth >= r["minDepth"]
        if "maxDepth" in r:
            m &= grid.depth <= r["maxDepth"]
        assert m.any(), r["id"]
        masks[r["id"]] = m
    return masks


def regions_json(regions: list[dict] = REGIONS) -> list[dict]:
    return [
        {"id": r["id"], "label": r["label"], "box": r["box"], **({"polygon": r["polygon"]} if "polygon" in r else {})}
        for r in regions
    ]


def region_means(values: np.ndarray, masks: dict[str, np.ndarray]) -> dict[str, float]:
    return {k: float(np.nanmean(values[m])) for k, m in masks.items()}
