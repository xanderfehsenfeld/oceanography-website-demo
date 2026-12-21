"""Monthly bottom dissolved oxygen, 2014-2024 (the hypoxia tracker).

The bottom layer of `oxygen` from the cas7_t0_x4b monthly-mean files, in
mg/L, and the area below 2, 3 and 5 mg/L in each region for each month.

Writes to <OUT_DIR>/:
  grid.json                      cropped grid coordinates (as sst_anomaly does)
  hypoxia/manifest.json          months, encodings, thresholds, regions
  hypoxia/oxygen/<year>.bin.gz   12 frames per year
  hypoxia/depth.bin.gz           1 frame: bottom depth, for the hover readout
  hypoxia/areas.json             km2 below each threshold, per region and month

Only the bottom layer is read: four compressed chunks (~35 MB) of each
~800 MB file, by HTTP range request. Resumable: each month is cached in
backend/.cache/oceanpipe/hypoxia as it arrives.

Usage: uv run --group pipeline python -m oceanpipe.hypoxia [--months N]
"""

from __future__ import annotations

import argparse
import gzip
import json
import os
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

from .common import (
    CACHE_DIR,
    FILL_THRESHOLD,
    NO_DATA,
    OUT_DIR,
    SURFACE_FILES,
    Encoding,
    Grid,
    human,
    load_grid,
    open_remote,
    write_gz,
    write_json,
)
from .regions import hypoxia_regions, region_masks, regions_json
from .sst_anomaly import write_grid

OUT = OUT_DIR / "hypoxia"

# The monthly files on the bucket run from 2014_01 to 2024_12 (there is no
# 2013, unlike the daily surface files).
YEARS = range(2014, 2025)

THRESHOLDS = [2, 3, 5]  # mg/L

# One byte holds a 0.05 mg/L bin: byte q is every value in [0.05 q, 0.05 (q + 1))
# and decodes to the middle of it. The thresholds are bin edges (bytes 40, 60
# and 100), so quantizing never moves a cell across a threshold: the site's
# outline, drawn from the bytes, encloses exactly the cells counted in
# areas.json. Values above 12.7 mg/L (0.03% of cells, all far above any
# threshold) are clipped.
BINS_PER_MG = 20
STEP = 1 / BINS_PER_MG
OXYGEN = Encoding(min=STEP / 2, max=STEP / 2 + 254 * STEP)


def quantize(oxygen: np.ndarray) -> np.ndarray:
    """Bytes that OXYGEN decodes. Encoding.encode would round to the nearest
    bin centre, which is the same thing except within float error of a bin
    edge; flooring v * 20 in float64 is exact there, and the edges are what
    matter here."""
    with np.errstate(invalid="ignore"):
        q = np.floor(np.clip(oxygen, 0, None).astype(np.float64) * BINS_PER_MG)
    return np.where(np.isfinite(q), np.minimum(q, 254), NO_DATA).astype(np.uint8)


DEPTH = Encoding(min=0.0, max=4000.0, scale="log1p")  # ~3% steps

MG_PER_MMOL_O2 = 31.998 / 1000  # molar mass of O2; mmol/m3 -> mg/L


def mg_per_litre_factor(units: str) -> float:
    """Multiplier from the model's oxygen units to mg/L. Fails on anything
    but mmol/m3 rather than guess."""
    u = units.lower().replace("_", " ")
    if "millimole" in u and "meter-3" in u.replace(" ", "").replace("metre", "meter"):
        return MG_PER_MMOL_O2
    raise ValueError(f"unexpected oxygen units: {units!r}")


def oxygen_units(monthly_file) -> tuple[str, str]:
    """(units, where they were read). The monthly files carry no units
    attribute on `oxygen`; the daily surface extraction of the same run does."""

    def read(f) -> str | None:
        u = f["oxygen"].attrs.get("units")
        return u.decode() if isinstance(u, bytes) else u

    units = read(monthly_file)
    if units:
        return units, "monthly file"
    units = read(open_remote(SURFACE_FILES[0]))
    assert units, "no units attribute for oxygen"
    return units, SURFACE_FILES[0]


def low_oxygen_areas(
    oxygen: np.ndarray, cell_km2: np.ndarray, masks: dict[str, np.ndarray]
) -> dict[str, dict[str, float]]:
    """km2 of each region whose bottom oxygen is below each threshold."""
    with np.errstate(invalid="ignore"):
        below = {t: oxygen < t for t in THRESHOLDS}
    return {k: {str(t): float(cell_km2[m & below[t]].sum()) for t in THRESHOLDS} for k, m in masks.items()}


# ------------------------------------------------------------------ reading

_grid: Grid | None = None


def _init(grid: Grid) -> None:
    global _grid
    _grid = grid


def month_path(year: int, month: int) -> str:
    return f"averages/monthly_mean_{year}_{month:02d}.nc"


def _cache_path(year: int, month: int) -> Path:
    return CACHE_DIR / "hypoxia" / f"bottom_oxygen_{year}_{month:02d}.npy"


def fetch_bottom_oxygen(ym: tuple[int, int]) -> tuple[int, int]:
    """Bottom-layer oxygen for one month, in the file's own units, cached."""
    assert _grid is not None
    path = _cache_path(*ym)
    if not path.exists():
        f = open_remote(month_path(*ym))
        # oxygen is (time, s_rho, eta, xi); s_rho runs bottom -> surface, so
        # level 0 is the layer on the sea floor.
        raw = f["oxygen"][0, 0, _grid.rows, _grid.cols].astype(np.float32)
        field = np.where(np.abs(raw) > FILL_THRESHOLD, np.nan, raw)
        path.parent.mkdir(parents=True, exist_ok=True)
        # Written under another name first, so an interrupted run never
        # leaves half a file that the next run would trust.
        tmp = path.with_suffix(f".{os.getpid()}.tmp")
        with open(tmp, "wb") as out:
            np.save(out, field)
        tmp.replace(path)
    return ym


# ----------------------------------------------------------------- checking


def check_outputs(cell_km2: np.ndarray, masks: dict[str, np.ndarray]) -> float:
    """Recompute every area from the frames as written (what the site draws)
    and compare with areas.json. Returns the largest difference in km2."""
    manifest = json.loads((OUT / "manifest.json").read_text())
    areas = json.loads((OUT / "areas.json").read_text())["regions"]
    cells = cell_km2.size
    worst = 0.0
    month = 0
    for name in manifest["oxygen"]["files"]:
        frames = np.frombuffer(gzip.decompress((OUT / name).read_bytes()), np.uint8)
        for k in range(frames.size // cells):
            field = OXYGEN.decode(frames[k * cells : (k + 1) * cells]).reshape(cell_km2.shape)
            for region, by_threshold in low_oxygen_areas(field, cell_km2, masks).items():
                for t, km2 in by_threshold.items():
                    worst = max(worst, abs(km2 - areas[region]["below"][t][month]))
            month += 1
    assert month == manifest["monthCount"], (month, manifest["monthCount"])
    return worst


# --------------------------------------------------------------------- main


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--workers", type=int, default=6)
    parser.add_argument("--months", type=int, default=None, help="only the first N months (for testing)")
    args = parser.parse_args()

    t0 = time.time()
    grid = load_grid()
    write_grid(grid)
    regions = hypoxia_regions()
    masks = region_masks(grid, regions)

    months = [(y, m) for y in YEARS for m in range(1, 13)][: args.months]
    first = open_remote(month_path(*months[0]))
    s_rho = first["s_rho"][:]
    assert s_rho[0] < s_rho[-1] < 0, "s_rho is not bottom -> surface"
    units, units_from = oxygen_units(first)
    factor = mg_per_litre_factor(units)
    # True cell areas: pm and pn are the grid's inverse spacings [1/m].
    cell_km2 = 1.0 / (first["pm"][grid.rows, grid.cols] * first["pn"][grid.rows, grid.cols]) / 1e6
    print(f"grid {grid.shape}; oxygen in {units!r} (from {units_from}), x {factor} -> mg/L")

    todo = [ym for ym in months if not _cache_path(*ym).exists()]
    print(f"{len(todo)} months to fetch ({len(months) - len(todo)} cached)")
    with ProcessPoolExecutor(args.workers, initializer=_init, initargs=(grid,)) as pool:
        for i, (y, m) in enumerate(pool.map(fetch_bottom_oxygen, todo)):
            if (i + 1) % 12 == 0 or i + 1 == len(todo):
                print(f"  {i + 1}/{len(todo)}: {month_path(y, m)} ({time.time() - t0:.0f}s)", flush=True)

    files = []
    total = 0
    series = {k: {str(t): [] for t in THRESHOLDS} for k in masks}
    lowest, highest, clipped, count = np.inf, -np.inf, 0, 0
    for year in sorted({y for y, _ in months}):
        frames = []
        for ym in [ym for ym in months if ym[0] == year]:
            oxygen = np.load(_cache_path(*ym)) * factor
            assert not np.isnan(oxygen[grid.water]).any(), ym
            lowest = min(lowest, float(np.nanmin(oxygen)))
            highest = max(highest, float(np.nanmax(oxygen)))
            clipped += int(np.sum(oxygen[grid.water] > OXYGEN.max))
            count += int(grid.water.sum())
            frames.append(quantize(oxygen).tobytes())
            for k, by_threshold in low_oxygen_areas(oxygen, cell_km2, masks).items():
                for t, km2 in by_threshold.items():
                    series[k][t].append(km2)
        name = f"oxygen/{year}.bin.gz"
        total += write_gz(OUT / name, b"".join(frames))
        files.append(name)
    total += write_gz(OUT / "depth.bin.gz", DEPTH.encode(np.where(grid.water, grid.depth, np.nan)).tobytes())
    print(f"bottom oxygen {lowest:.2f}..{highest:.2f} mg/L, {clipped / count:.4%} of values clipped")

    write_json(
        OUT / "areas.json",
        {
            "units": "km2",
            "thresholds": THRESHOLDS,
            "regions": {
                k: {"totalKm2": float(cell_km2[m].sum()), "below": series[k]} for k, m in masks.items()
            },
        },
    )
    write_json(
        OUT / "manifest.json",
        {
            "title": "Monthly bottom dissolved oxygen",
            "model": "cas7_t0_x4b",
            "sources": {"means": "averages/monthly_mean_YYYY_MM.nc"},
            "units": "mg/L",
            "sourceUnits": units,
            "start": {"year": months[0][0], "month": months[0][1]},
            "monthCount": len(months),
            "framesPerFile": 12,
            "oxygen": {"encoding": OXYGEN.to_json(), "files": files},
            "depth": {"encoding": DEPTH.to_json(), "file": "depth.bin.gz", "units": "m"},
            "thresholds": THRESHOLDS,
            "regions": regions_json(regions),
            "areas": "areas.json",
        },
    )

    worst = check_outputs(cell_km2, masks)
    print(f"cross-check: areas recomputed from the written frames differ by at most {worst:.4f} km2")
    # areas.json is rounded to 5 decimals; anything larger would be a cell
    # that changed sides of a threshold when it was quantized.
    assert worst < 0.01, worst
    print(f"wrote {human(total)} of frames to {OUT} in {time.time() - t0:.0f}s")


if __name__ == "__main__":
    main()
