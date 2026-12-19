"""Shared pieces of the extraction pipeline: remote access, the cropped grid,
value quantization and output writing.

Output format (read by lib/ocean/ on the site)
----------------------------------------------
* Gridded values are quantized to one byte per cell: 0..254 map linearly
  (or on a log1p scale) onto [min, max]; 255 means "no data" (land).
* A frame is the cropped grid in row-major order, rows south -> north and
  columns west -> east (the model's own eta/xi order).
* Binary files are gzip-compressed and named *.bin.gz. The site decompresses
  them itself, so it works whether or not the host adds Content-Encoding.
* Everything else (grid coordinates, dates, encodings, region series) is JSON.
"""

from __future__ import annotations

import gzip
import json
import math
import os
from dataclasses import dataclass
from pathlib import Path

import fsspec
import h5py
import numpy as np

BASE_URL = "https://s3.kopah.uw.edu/cas7-t0-x4b/"

# Where outputs go: the site's public/data/ocean by default.
REPO_ROOT = Path(__file__).resolve().parents[2]
OUT_DIR = Path(os.environ.get("OCEAN_DATA_OUT", REPO_ROOT / "public" / "data" / "ocean"))

# Work files (resumable intermediate arrays) that never get published.
CACHE_DIR = Path(os.environ.get("OCEAN_PIPELINE_CACHE", REPO_ROOT / "backend" / ".cache" / "oceanpipe"))

# Crop to the area the site's map can show (MapView's maxBounds, plus a
# margin), which drops ~45% of the model domain that nobody can scroll to.
CROP = {"south": 44.2, "north": 51.8, "west": -127.2}

GRID_SOURCE = "climatologies/monthly_clim_01.nc"

SURFACE_FILES = [
    "for_kopah/surface2_surf_lowpass_2013.01.01_2019.12.31.nc",
    "for_kopah/surface2_surf_lowpass_2020.01.01_2024.12.31.nc",
]

FILL_THRESHOLD = 1e10  # model fill value is 1e20

NO_DATA = 255


def open_remote(path: str) -> h5py.File:
    """Open a NetCDF4 file on the bucket without downloading it: h5py reads
    only the byte ranges it needs."""
    handle = fsspec.open(BASE_URL + path, block_size=2**20, cache_type="blockcache").open()
    return h5py.File(handle, "r")


@dataclass
class Grid:
    native_shape: tuple[int, int]
    row_start: int
    col_start: int
    lat: np.ndarray  # (rows,) cell-centre latitudes, south -> north
    lon: np.ndarray  # (cols,) cell-centre longitudes, west -> east
    depth: np.ndarray  # (rows, cols) bathymetry h [m]
    water: np.ndarray  # (rows, cols) bool

    @property
    def shape(self) -> tuple[int, int]:
        return (len(self.lat), len(self.lon))

    @property
    def rows(self) -> slice:
        return slice(self.row_start, self.row_start + len(self.lat))

    @property
    def cols(self) -> slice:
        return slice(self.col_start, self.col_start + len(self.lon))

    def crop(self, native: np.ndarray) -> np.ndarray:
        """Crop a native (…, eta, xi) array and turn fill values into NaN."""
        out = np.asarray(native[..., self.rows, self.cols], dtype=np.float32)
        return np.where(np.abs(out) > FILL_THRESHOLD, np.nan, out)

    def to_json(self) -> dict:
        return {
            "nativeShape": list(self.native_shape),
            "rowStart": self.row_start,
            "colStart": self.col_start,
            "lat": [round(float(v), 5) for v in self.lat],
            "lon": [round(float(v), 5) for v in self.lon],
        }


def load_grid() -> Grid:
    f = open_remote(GRID_SOURCE)
    lon2 = f["lon_rho"][:]
    lat2 = f["lat_rho"][:]
    # The LiveOcean grid is "plaid": longitude depends only on the column and
    # latitude only on the row. The site relies on this for fast lookups.
    assert np.ptp(lon2, axis=0).max() == 0 and np.ptp(lat2, axis=1).max() == 0, "grid is not plaid"
    lon, lat = lon2[0], lat2[:, 0]
    rows = np.flatnonzero((lat >= CROP["south"]) & (lat <= CROP["north"]))
    cols = np.flatnonzero(lon >= CROP["west"])
    r0, r1, c0, c1 = rows[0], rows[-1] + 1, cols[0], cols[-1] + 1
    return Grid(
        native_shape=lon2.shape,
        row_start=int(r0),
        col_start=int(c0),
        lat=lat[r0:r1],
        lon=lon[c0:c1],
        depth=f["h"][r0:r1, c0:c1].astype(np.float32),
        water=f["mask_rho"][r0:r1, c0:c1] > 0,
    )


@dataclass(frozen=True)
class Encoding:
    """Maps floats onto 0..254 (255 = no data)."""

    min: float
    max: float
    scale: str = "linear"  # or "log1p" for skewed quantities like phytoplankton

    def _fwd(self, v):
        return np.log1p(v) if self.scale == "log1p" else v

    def encode(self, values: np.ndarray) -> np.ndarray:
        lo, hi = self._fwd(self.min), self._fwd(self.max)
        with np.errstate(invalid="ignore"):
            t = (self._fwd(np.clip(values, self.min, self.max)) - lo) / (hi - lo)
        q = np.rint(t * 254)
        return np.where(np.isfinite(q), q, NO_DATA).astype(np.uint8)

    def decode(self, q: np.ndarray) -> np.ndarray:
        lo, hi = self._fwd(self.min), self._fwd(self.max)
        v = lo + q.astype(np.float64) / 254 * (hi - lo)
        if self.scale == "log1p":
            v = np.expm1(v)
        return np.where(q == NO_DATA, np.nan, v)

    def to_json(self) -> dict:
        return {"min": self.min, "max": self.max, "scale": self.scale}


def write_gz(path: Path, data: bytes) -> int:
    path.parent.mkdir(parents=True, exist_ok=True)
    # mtime=0 keeps the output byte-identical between runs (clean git diffs).
    blob = gzip.compress(data, compresslevel=9, mtime=0)
    path.write_bytes(blob)
    return len(blob)


def write_json(path: Path, obj) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)

    def clean(o):
        if isinstance(o, float):
            return None if not math.isfinite(o) else round(o, 5)
        if isinstance(o, dict):
            return {k: clean(v) for k, v in o.items()}
        if isinstance(o, (list, tuple)):
            return [clean(v) for v in o]
        if isinstance(o, np.generic):
            return clean(o.item())
        return o

    path.write_text(json.dumps(clean(obj), separators=(",", ":")))


def human(n: float) -> str:
    for unit in ["B", "KB", "MB", "GB"]:
        if n < 1024:
            return f"{n:.1f} {unit}"
        n /= 1024
    return f"{n:.1f} TB"
