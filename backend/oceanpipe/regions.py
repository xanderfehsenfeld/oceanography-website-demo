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


def region_masks(grid: Grid) -> dict[str, np.ndarray]:
    lat2 = grid.lat[:, None]
    lon2 = grid.lon[None, :]
    masks = {}
    for r in REGIONS:
        m = grid.water.copy()
        if r["box"]:
            b = r["box"]
            m &= (lat2 >= b["south"]) & (lat2 <= b["north"]) & (lon2 >= b["west"]) & (lon2 <= b["east"])
        if "minDepth" in r:
            m &= grid.depth >= r["minDepth"]
        if "maxDepth" in r:
            m &= grid.depth <= r["maxDepth"]
        assert m.any(), r["id"]
        masks[r["id"]] = m
    return masks


def regions_json() -> list[dict]:
    return [{"id": r["id"], "label": r["label"], "box": r["box"]} for r in REGIONS]


def region_means(values: np.ndarray, masks: dict[str, np.ndarray]) -> dict[str, float]:
    return {k: float(np.nanmean(values[m])) for k, m in masks.items()}
