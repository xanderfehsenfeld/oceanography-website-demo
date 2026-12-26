"""Which named water a point is in: the website's own outlines, so that the
assistant and the maps use the same names. The files are written by
`pnpm run waters:build`; lib/places/regions.ts describes the first. The other
has the water of each cell of the ocean model's grid, numbered likewise.

Outlines © OpenStreetMap contributors, ODbL."""

import gzip
import json
import math
import struct
from bisect import bisect_right
from functools import cache
from pathlib import Path

import numpy as np

DATA = Path(__file__).resolve().parent.parent / "data"
FILE = DATA / "ocean-waters.bin"
CELLS_FILE = DATA / "water-cells.bin.gz"
WORLD = 2 ** 18  # cells round the globe: lib/places/regions.ts, REGION_ZOOM
# The ocean model's shoreline is coarser than the map's, so drifters can be a
# little way onto the map's land
NEAR_CELLS = 5
UNNAMED = "water without a name"


def _varint(data, i):
    value = shift = 0
    while True:
        byte = data[i]
        i += 1
        value |= (byte & 127) << shift
        if byte < 128:
            return value, i
        shift += 7


@cache
def _grid():
    """The header, and each row as (where its runs start, their values)"""
    data = FILE.read_bytes()
    [length] = struct.unpack_from("<I", data)
    header = json.loads(data[4:4 + length])
    rows, i = [], 4 + length
    for _ in range(header["rows"]):
        starts, values, col = [], [], 0
        while col < header["cols"]:
            value, i = _varint(data, i)
            cells, i = _varint(data, i)
            starts.append(col)
            values.append(value)
            col += cells
        rows.append((starts, values))
    return header, rows


def region_at(lat, lon) -> dict | None:
    """The region at a point, or the nearest within NEAR_CELLS"""
    header, rows = _grid()
    x = (lon + 180) / 360 * WORLD - header["col0"]
    s = math.sin(math.radians(lat))
    y = (0.5 - math.log((1 + s) / (1 - s)) / (4 * math.pi)) * WORLD - header["row0"]
    col, row = math.floor(x), math.floor(y)

    def value_at(r, c):
        if not (0 <= r < header["rows"] and 0 <= c < header["cols"]):
            return 0
        starts, values = rows[r]
        return values[bisect_right(starts, c) - 1]

    value = value_at(row, col)
    if not value:
        near = range(-NEAR_CELLS, NEAR_CELLS + 1)
        _, value = min(
            ((math.hypot(col + dc + 0.5 - x, row + dr + 0.5 - y), found)
             for dr in near for dc in near
             if (found := value_at(row + dr, col + dc))
             and math.hypot(col + dc + 0.5 - x, row + dr + 0.5 - y) <= NEAR_CELLS),
            default=(0, 0))
    return header["regions"][value - 1] if value else None


def water_name(lat, lon) -> str:
    region = region_at(lat, lon)
    return region["name"] if region else UNNAMED


def regions() -> list[dict]:
    return _grid()[0]["regions"]


@cache
def model_cells() -> np.ndarray:
    """For each cell of the model's grid, row by row from the south-west: the
    place of its water in regions() counted from 1, or 0"""
    return np.frombuffer(gzip.decompress(CELLS_FILE.read_bytes()), "<u2")
