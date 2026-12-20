"""Spring bloom start date, per model cell and year (the bloom timing page).

For every water cell and every calendar year of the daily surface files, the
day the spring phytoplankton bloom starts, by the definition in DEFINITION
below (see "Bloom start" in README.md for why this one).

Writes to <OUT_DIR>/bloom/:
  manifest.json             years, definition, encodings, regions, file names
  start/<year>.bin.gz       1 frame: day of year the bloom starts (1 = 1 Jan)
  median.bin.gz             1 frame: each cell's median start day over the years
  blocks/start.bin.gz       the same detection on 8 x 8-cell block averages
  blocks/threshold.bin.gz   ... and each block's threshold, per year (float32)
  regions.json              per region and year: median and quartiles of the
                            cells' start days, and a least-squares trend

A frame byte is the day of year itself; 254 means "water, but no bloom start
found" and 255 is land, so a missing bloom can never be read as a date.

The block files serve the page's click-a-point chart. That chart draws the
daily series the surface step already publishes (surface/series, averages
over 8 x 8 cells), so the start day and threshold it marks are computed here
on the same block averages, by the same function, at full precision.

Reads the same daily chunks as `oceanpipe.surface series` (and reuses its
reader), phytoplankton only: ~4 GB streamed by range request, a year at a
time so that only one year of the full grid is ever in memory. Resumable:
each finished year is cached in backend/.cache/oceanpipe/bloom. Needs
`oceanpipe.surface index` to have run (it finds the days in the source).

Usage:
  uv run --group pipeline python -m oceanpipe.bloom [--years 2015,2016] [--keep-daily]
"""

from __future__ import annotations

import argparse
import datetime as dt
import gzip
import hashlib
import json
import os
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import asdict, dataclass
from pathlib import Path

import numpy as np

from .common import CACHE_DIR, NO_DATA, OUT_DIR, SURFACE_FILES, Encoding, Grid, human, load_grid, open_remote, write_gz, write_json
from .regions import hypoxia_regions, region_masks, regions_json
from .sst_anomaly import write_grid
from .surface import BLOCK, _load_index, _read_manifest, block_means, fetch_day

OUT = OUT_DIR / "bloom"
CACHE = CACHE_DIR / "bloom"

VARIABLE = "phytoplankton"


@dataclass(frozen=True)
class Definition:
    """What "the bloom starts" means. The one place to change it: the map,
    the regional chart and the click-a-point chart all come from
    `bloom_start` called with this, and the page prints these numbers."""

    # Centred running mean applied before anything else [days].
    smooth_days: int = 7
    # The threshold is the cell's own median for that calendar year, raised
    # by this fraction (0.05 = 5% above the median).
    above_median: float = 0.05
    # The smoothed series must stay above the threshold this many days.
    persist_days: int = 14
    # Only starts inside this part of the year count (month, day), inclusive.
    window_start: tuple[int, int] = (1, 1)
    window_end: tuple[int, int] = (7, 31)

    def window(self, year: int) -> tuple[int, int]:
        """The search window as 0-based day indices of `year`, inclusive."""
        first = dt.date(year, 1, 1)
        return (
            (dt.date(year, *self.window_start) - first).days,
            (dt.date(year, *self.window_end) - first).days,
        )

    def to_json(self) -> dict:
        return {
            "smoothDays": self.smooth_days,
            "aboveMedian": self.above_median,
            "persistDays": self.persist_days,
            "windowStart": list(self.window_start),
            "windowEnd": list(self.window_end),
        }

    def key(self) -> str:
        return hashlib.sha1(json.dumps(asdict(self), sort_keys=True).encode()).hexdigest()[:10]


DEFINITION = Definition()

# Frame bytes: the day of year as it is (1..213 fit easily), so the encoding
# is the identity on 0..254 and a byte needs no manifest to be read.
START = Encoding(min=0.0, max=254.0)
NO_BLOOM = 254

# A cell's "usual" start day is its median over the years in which a start
# was found; with fewer years than this there is no usual to compare with.
MEDIAN_MIN_YEARS = 8

# Two-sided 95% points of Student's t for 1..30 degrees of freedom (the trend
# has years - 2). Tabulated so the pipeline does not need scipy.
T_975 = [
    12.706, 4.303, 3.182, 2.776, 2.571, 2.447, 2.365, 2.306, 2.262, 2.228,
    2.201, 2.179, 2.160, 2.145, 2.131, 2.120, 2.110, 2.101, 2.093, 2.086,
    2.080, 2.074, 2.069, 2.064, 2.060, 2.056, 2.052, 2.048, 2.045, 2.042,
]  # fmt: skip


# ---------------------------------------------------------------- detection


def smooth(series: np.ndarray, days: int) -> np.ndarray:
    """Centred running mean along axis 0. At the ends of the year the window
    shrinks to the days that exist, so nothing is invented past 1 January or
    31 December."""
    if days <= 1:
        return series.astype(np.float32, copy=True)
    assert days % 2 == 1, "the smoothing window must be an odd number of days"
    n = series.shape[0]
    half = days // 2
    total = np.zeros((n + 1, *series.shape[1:]), np.float64)
    np.cumsum(series, axis=0, out=total[1:])
    lo = np.clip(np.arange(n) - half, 0, n)
    hi = np.clip(np.arange(n) + half + 1, 0, n)
    count = (hi - lo).reshape(-1, *([1] * (series.ndim - 1)))
    return ((total[hi] - total[lo]) / count).astype(np.float32)


def bloom_start(series: np.ndarray, year: int, definition: Definition = DEFINITION) -> tuple[np.ndarray, np.ndarray]:
    """Bloom start for one calendar year of daily values.

    `series` is (days in the year, cells) or just (days,). Returns
    (start, threshold): `start` is the day of year (1 = 1 January) as an
    integer, 0 where no start was found; `threshold` is the value the
    smoothed series had to exceed.

    The start is the first day in the search window on which the smoothed
    series rises above the threshold, having been at or below it the day
    before, and then stays above it for `persist_days` days in a row. A cell
    that is already above its threshold on the first day of the year has no
    start until it has dropped below and risen again: what is dated is a
    rise, not a level.
    """
    single = series.ndim == 1
    values = series.reshape(series.shape[0], -1)
    days = values.shape[0]
    assert days == (dt.date(year + 1, 1, 1) - dt.date(year, 1, 1)).days, (days, year)

    threshold = (np.median(values, axis=0) * (1 + definition.above_median)).astype(np.float32)
    with np.errstate(invalid="ignore"):
        above = smooth(values, definition.smooth_days) > threshold

    # stays[d]: above on every one of the days d .. d + persist - 1 (a run
    # that reaches past 31 December cannot be confirmed and does not count).
    n = definition.persist_days
    run = np.zeros((days + 1, values.shape[1]), np.int32)
    np.cumsum(above, axis=0, out=run[1:])
    stays = np.zeros_like(above)
    if days >= n:
        stays[: days - n + 1] = (run[n:] - run[: days - n + 1]) == n

    rises = np.zeros_like(above)
    rises[1:] = stays[1:] & ~above[:-1]
    first, last = definition.window(year)
    rises[:first] = False
    rises[last + 1 :] = False

    start = np.where(rises.any(axis=0), rises.argmax(axis=0) + 1, 0).astype(np.int16)
    # A cell with missing days has no median and no start.
    start[~np.isfinite(threshold)] = 0
    if single:
        return start[0], threshold[0]
    return start.reshape(series.shape[1:]), threshold.reshape(series.shape[1:])


def to_bytes(start: np.ndarray, valid: np.ndarray) -> np.ndarray:
    """Start days as frame bytes: the day itself, NO_BLOOM where water has
    no start, NO_DATA where there is no water."""
    assert start.max(initial=0) < NO_BLOOM
    out = np.where(start > 0, start, NO_BLOOM).astype(np.uint8)
    return np.where(valid, out, NO_DATA).astype(np.uint8)


def median_start(frames: np.ndarray, min_years: int = MEDIAN_MIN_YEARS) -> np.ndarray:
    """Each cell's median start day over the years (frames: years x cells, as
    bytes), rounded to a whole day; NO_BLOOM where fewer than `min_years`
    years have a start."""
    found = frames < NO_BLOOM
    days = np.where(found, frames, np.nan).astype(np.float32)
    count = found.sum(axis=0)
    enough = count >= min_years
    med = np.full(frames.shape[1:], NO_BLOOM, np.uint8)
    if enough.any():
        med[enough] = np.floor(np.nanmedian(days[:, enough], axis=0) + 0.5).astype(np.uint8)
    return np.where((frames == NO_DATA).all(axis=0), NO_DATA, med).astype(np.uint8)


# ------------------------------------------------------------ regional stats


def region_stats(frame: np.ndarray, masks: dict[str, np.ndarray]) -> dict[str, dict]:
    """Median and quartiles of the start day over each region's cells, from
    a frame as written. Cells without a start are counted, not averaged in."""
    out = {}
    for k, m in masks.items():
        values = frame[m]
        values = values[values != NO_DATA]
        days = values[values < NO_BLOOM].astype(np.float64)
        q25, q50, q75 = np.percentile(days, [25, 50, 75]) if days.size else (np.nan,) * 3
        out[k] = {"cells": int(values.size), "found": int(days.size), "median": float(q50), "q25": float(q25), "q75": float(q75)}
    return out


def trend(years: list[int], values: list[float]) -> dict:
    """Ordinary least-squares line through (year, value), with the 95%
    confidence interval of its slope from the scatter about the line
    (Student's t, n - 2 degrees of freedom). Years without a value are left
    out. This treats the years as independent, which is the usual, slightly
    optimistic, assumption."""
    x = np.asarray(years, np.float64)
    y = np.asarray(values, np.float64)
    ok = np.isfinite(y)
    x, y = x[ok], y[ok]
    n = int(x.size)
    if n < 3:
        return {"n": n, "slope": None, "ci95": None, "intercept": None, "meanYear": None, "distinguishable": False}
    mx = x.mean()
    sxx = float(((x - mx) ** 2).sum())
    slope = float(((x - mx) * (y - y.mean())).sum() / sxx)
    resid = y - (y.mean() + slope * (x - mx))
    se = float(np.sqrt((resid**2).sum() / (n - 2) / sxx))
    ci = T_975[min(n - 2, len(T_975)) - 1] * se
    return {
        "n": n,
        "slope": slope,  # days per year
        "ci95": ci,  # the slope is slope ± ci95 with 95% confidence
        "intercept": float(y.mean()),  # the line's value at meanYear
        "meanYear": float(mx),
        "distinguishable": bool(abs(slope) > ci),
    }


def stats_json(years: list[int], frames: list[np.ndarray], masks: dict[str, np.ndarray]) -> dict:
    per_year = [region_stats(f, masks) for f in frames]
    regions = {}
    for k in masks:
        series = {key: [s[k][key] for s in per_year] for key in ("median", "q25", "q75", "found")}
        regions[k] = {"cells": per_year[0][k]["cells"], **series, "trend": trend(years, series["median"])}
    return {"units": "day of year (1 = 1 January)", "years": years, "regions": regions}


# ------------------------------------------------------------------ reading


def year_days(manifest: dict, year: int) -> range | None:
    """Indices, in the surface files' day numbering, of every day of `year`;
    None unless the files hold the whole year."""
    start = dt.date.fromisoformat(manifest["start"])
    first = (dt.date(year, 1, 1) - start).days
    last = (dt.date(year, 12, 31) - start).days
    if first < 0 or last >= manifest["dayCount"]:
        return None
    return range(first, last + 1)


def complete_years(manifest: dict) -> list[int]:
    start = dt.date.fromisoformat(manifest["start"])
    end = start + dt.timedelta(days=manifest["dayCount"] - 1)
    return [y for y in range(start.year, end.year + 1) if year_days(manifest, y) is not None]


def _save(path: Path, **arrays) -> None:
    # Written under another name first, so an interrupted run never leaves
    # half a file that the next run would trust.
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(f".{os.getpid()}.tmp")
    with open(tmp, "wb") as out:
        np.savez(out, **arrays)
    tmp.replace(path)


def fetch_year(manifest: dict, index: np.ndarray, grid: Grid, year: int, workers: int, keep: bool) -> tuple[np.ndarray, np.ndarray]:
    """A year of daily surface phytoplankton: (days, water cells) and the
    8 x 8 block means (days, blocks), both float32."""
    daily_path = CACHE / f"daily_{year}.npz"
    if daily_path.exists():
        with np.load(daily_path) as z:
            return z["cells"], z["blocks"]
    days = year_days(manifest, year)
    assert days is not None, year
    br, bc = -(-grid.shape[0] // BLOCK), -(-grid.shape[1] // BLOCK)
    cells = np.empty((len(days), int(grid.water.sum())), np.float32)
    blocks = np.empty((len(days), br * bc), np.float32)

    def work(i: int) -> None:
        field = grid.crop(fetch_day(manifest, index, days[i]))
        cells[i] = field[grid.water]
        blocks[i] = block_means(np.where(grid.water, field, np.nan), BLOCK).reshape(-1)

    with ThreadPoolExecutor(workers) as pool:
        list(pool.map(work, range(len(days))))
    if keep:
        _save(daily_path, cells=cells, blocks=blocks)
    return cells, blocks


def detect_year(cells: np.ndarray, blocks: np.ndarray, year: int, definition: Definition) -> dict[str, np.ndarray]:
    """Run the detection on a year of cells (in slices, to bound memory) and
    on the block means."""
    start = np.empty(cells.shape[1], np.int16)
    valid = np.empty(cells.shape[1], bool)
    step = 40_000
    for lo in range(0, cells.shape[1], step):
        part = cells[:, lo : lo + step]
        start[lo : lo + step], threshold = bloom_start(part, year, definition)
        valid[lo : lo + step] = np.isfinite(threshold)
    block_start, block_threshold = bloom_start(blocks, year, definition)
    return {
        "cells": to_bytes(start, valid),
        "blocks": to_bytes(block_start, np.isfinite(block_threshold)),
        "block_threshold": block_threshold.astype("<f4"),
    }


# ----------------------------------------------------------------- checking


def check_outputs(masks: dict[str, np.ndarray]) -> float:
    """Recompute the regional statistics from the frames as written (what
    the site draws) and compare with regions.json. Returns the largest
    difference in days."""
    manifest = json.loads((OUT / "manifest.json").read_text())
    stats = json.loads((OUT / "regions.json").read_text())
    shape = next(iter(masks.values())).shape
    frames = [
        np.frombuffer(gzip.decompress((OUT / name).read_bytes()), np.uint8).reshape(shape)
        for name in manifest["start"]["files"]
    ]
    again = stats_json(manifest["years"], frames, masks)
    worst = 0.0
    for k, region in again["regions"].items():
        written = stats["regions"][k]
        assert written["found"] == region["found"] and written["cells"] == region["cells"], k
        for key in ("median", "q25", "q75"):
            for a, b in zip(region[key], written[key]):
                worst = max(worst, abs(a - b))
        for key in ("slope", "ci95"):
            worst = max(worst, abs(region["trend"][key] - written["trend"][key]))
    return worst


# --------------------------------------------------------------------- main


def units_of(variable: str) -> tuple[str, str]:
    attrs = open_remote(SURFACE_FILES[0])[variable].attrs

    def text(key: str) -> str:
        v = attrs[key]
        return v.decode() if isinstance(v, bytes) else str(v)

    return text("units"), text("long_name")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--workers", type=int, default=12)
    parser.add_argument("--years", default=None, help="comma-separated years (for testing); default: every complete year")
    parser.add_argument(
        "--keep-daily",
        action="store_true",
        help="also cache each year's daily values (~390 MB a year), so a changed definition can be re-run without downloading",
    )
    args = parser.parse_args()

    t0 = time.time()
    manifest = _read_manifest()
    assert manifest, "run `oceanpipe.surface index` first"
    index = _load_index(VARIABLE)
    grid = load_grid()
    write_grid(grid)
    regions = hypoxia_regions()
    masks = region_masks(grid, regions)
    units, long_name = units_of(VARIABLE)
    years = complete_years(manifest)
    if args.years:
        years = [int(y) for y in args.years.split(",")]
    definition = DEFINITION
    print(f"grid {grid.shape}, {int(grid.water.sum())} water cells; {long_name} in {units!r}; years {years[0]}-{years[-1]}")
    print(f"definition {definition}")

    results = []
    fetched = 0
    for year in years:
        path = CACHE / f"start_{year}_{definition.key()}.npz"
        if not path.exists():
            had_daily = (CACHE / f"daily_{year}.npz").exists()
            cells, blocks = fetch_year(manifest, index, grid, year, args.workers, args.keep_daily)
            if not had_daily:
                days = year_days(manifest, year)
                fetched += int(index[days.start : days.stop, 1].sum())
            _save(path, **detect_year(cells, blocks, year, definition))
            del cells, blocks
            print(f"  {year} done ({time.time() - t0:.0f}s, {human(fetched)} downloaded so far)", flush=True)
        with np.load(path) as z:
            results.append({k: z[k] for k in z.files})

    frames = []
    files = []
    total = 0
    no_bloom = []
    for year, r in zip(years, results):
        frame = np.full(grid.shape, NO_DATA, np.uint8)
        frame[grid.water] = r["cells"]
        frames.append(frame)
        name = f"start/{year}.bin.gz"
        total += write_gz(OUT / name, frame.tobytes())
        files.append(name)
        water = frame[frame != NO_DATA]
        no_bloom.append(float(np.mean(water == NO_BLOOM)))
    stack = np.stack(frames)
    total += write_gz(OUT / "median.bin.gz", median_start(stack).tobytes())
    total += write_gz(OUT / "blocks" / "start.bin.gz", np.stack([r["blocks"] for r in results]).tobytes())
    total += write_gz(OUT / "blocks" / "threshold.bin.gz", np.stack([r["block_threshold"] for r in results]).tobytes())

    write_json(OUT / "regions.json", stats_json(years, frames, masks))
    br, bc = -(-grid.shape[0] // BLOCK), -(-grid.shape[1] // BLOCK)
    write_json(
        OUT / "manifest.json",
        {
            "title": "Spring bloom start date",
            "model": "cas7_t0_x4b",
            "sources": {"daily": SURFACE_FILES},
            "variable": VARIABLE,
            "longName": long_name,
            "sourceUnits": units,
            "layer": "surface (top model layer), tidally averaged daily values",
            "years": years,
            "definition": definition.to_json(),
            "units": "day of year (1 = 1 January)",
            "noBloom": NO_BLOOM,
            "noBloomFraction": no_bloom,
            "start": {"encoding": START.to_json(), "files": files},
            "median": {"encoding": START.to_json(), "file": "median.bin.gz", "minYears": MEDIAN_MIN_YEARS},
            "blocks": {
                "blockSize": BLOCK,
                "rows": br,
                "cols": bc,
                "start": "blocks/start.bin.gz",
                "threshold": "blocks/threshold.bin.gz",
                "layout": "year-major; threshold is little-endian float32 in the source units",
            },
            "regions": regions_json(regions),
            "stats": "regions.json",
        },
    )

    worst = check_outputs(masks)
    print(f"cross-check: regional statistics recomputed from the written frames differ by at most {worst:.6f} days")
    # regions.json is rounded to 5 decimals; anything larger is a real disagreement.
    assert worst < 1e-4, worst
    for year, share in zip(years, no_bloom):
        print(f"  {year}: no bloom start found in {share:.1%} of water cells")
    print(f"downloaded {human(fetched)}; wrote {human(total)} to {OUT} in {time.time() - t0:.0f}s")


if __name__ == "__main__":
    main()
