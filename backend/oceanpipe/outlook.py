"""Is the forecast unusual for the time of year? Inputs for the Ocean
Forecast's outlook (app/interactive/ocean/forecast/outlook.ts).

The comparison itself runs in the browser, because it is about whatever the
reader is looking at: the water on screen, or a pin. It ranks the forecast's
daily mean over that water among the 2013-2024 hindcast's daily means over
the same water, on every day within 15 days of the same calendar date: a
day-of-year percentile climatology (README.md, "The forecast outlook").

Steps:

  python -m oceanpipe.outlook blocks
      Once, after `surface series` (it reads that step's published tiles):
      the hindcast's daily surface means over 32 x 32-cell blocks, every
      second day, for the area on screen. Pins use `surface series`' own
      8 x 8-cell blocks.

  python -m oceanpipe.outlook check [--every 7]
      Ranks archived forecasts (July 2025 on) against the hindcast the same
      way, to see whether the forecast model can be compared with the
      hindcast model at all (they are different versions). Prints a table;
      the decision it supports is COMPARABLE below.

The forecast step writes the other input, each forecast day's mean field
(`daily_means`).
"""

from __future__ import annotations

import argparse
import datetime as dt
import gzip
import json
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

from .common import NO_DATA, OUT_DIR, Encoding, human, load_grid, write_gz, write_json
from .regions import REGIONS, region_masks

OUT = OUT_DIR / "outlook"
SURFACE = OUT_DIR / "surface"

# Surface variables with a daily hindcast (surface.py's VARIABLES)
RECORDED = ("temp", "salt", "oxygen", "phytoplankton", "NO3")

# Whether the forecast model (cas7_t2_x11b) can be ranked against the
# hindcast model (cas7_t0_x4b), from `check` (README.md has the table). A
# variable fails in a region when its median rank there is outside 30-70,
# or more than 25% of days are beyond the 10th or the 90th percentile.
# True: everywhere; False: nowhere; or where not, and which way it runs.
COMPARABLE = {
    "temp": True,
    "salt": True,
    "oxygen": {"except": "pugetsound", "runs": "higher"},
    "phytoplankton": {"except": "offshore", "runs": "lower"},
    # Lower than the hindcast in 5 of 7 regions, most in Puget Sound; LiveOcean
    # documents the hindcast's as biased high in the Salish Sea
    "NO3": False,
}

BLOCK = 32  # cells per side of a block for the area on screen
EVERY = 2  # keep every second day of the record
WINDOW = 15  # days either side of the calendar date (also in outlook.ts)


# ------------------------------------------------------------------ blocks


def fine_series(var: str, manifest: dict) -> tuple[np.ndarray, int]:
    """The published 8 x 8-cell block series of a variable, as bytes
    (days, block rows, block cols)."""
    s = manifest["series"]
    days, tile, br, bc = manifest["dayCount"], s["tileSize"], s["blockRows"], s["blockCols"]
    out = np.full((days, br, bc), NO_DATA, np.uint8)
    for ty in range(-(-br // tile)):
        for tx in range(-(-bc // tile)):
            path = SURFACE / s["path"].replace("{var}", var).replace("{ty}", str(ty)).replace("{tx}", str(tx))
            if not path.exists():
                continue  # all land
            raw = np.frombuffer(gzip.decompress(path.read_bytes()), np.uint8).reshape(tile, tile, days)
            values = np.cumsum(raw, axis=-1, dtype=np.uint64).astype(np.uint8) if s["delta"] else raw
            rs = slice(ty * tile, min((ty + 1) * tile, br))
            cs = slice(tx * tile, min((tx + 1) * tile, bc))
            out[:, rs, cs] = values[: rs.stop - rs.start, : cs.stop - cs.start].transpose(2, 0, 1)
    return out, s["blockSize"]


def water_counts(water: np.ndarray, block: int) -> np.ndarray:
    """Water cells in each block (blocks padded at the north and east edges)."""
    rows, cols = water.shape
    br, bc = -(-rows // block), -(-cols // block)
    padded = np.zeros((br * block, bc * block), bool)
    padded[:rows, :cols] = water
    return padded.reshape(br, block, bc, block).sum(axis=(1, 3))


def coarsen(fine: np.ndarray, weights: np.ndarray, factor: int) -> np.ndarray:
    """Weighted means of factor x factor groups of fine blocks: (days, R, C)
    -> (days, R/factor, C/factor), weights (R, C), NaN in a fine block is
    left out. The weights are water cells, so a coarse block's value is the
    mean over its water cells, as if computed from the cells themselves."""
    days, r, c = fine.shape
    R, C = -(-r // factor), -(-c // factor)
    v = np.full((days, R * factor, C * factor), np.nan, np.float32)
    v[:, :r, :c] = fine
    w = np.zeros((R * factor, C * factor), np.float32)
    w[:r, :c] = weights
    w = np.broadcast_to(w, v.shape) * np.isfinite(v)
    total = (np.nan_to_num(v) * w).reshape(days, R, factor, C, factor).sum(axis=(2, 4))
    weight = w.reshape(days, R, factor, C, factor).sum(axis=(2, 4))
    with np.errstate(invalid="ignore", divide="ignore"):
        return np.where(weight > 0, total / weight, np.nan).astype(np.float32)


def excluded_blocks(grid, weights: np.ndarray) -> dict[str, list[int]]:
    """For each variable comparable except in a region: the blocks (row-major
    indices) whose water is mostly in that region."""
    masks = region_masks(grid, REGIONS)
    out = {}
    for var, rule in COMPARABLE.items():
        if isinstance(rule, dict):
            inside = water_counts(masks[rule["except"]], BLOCK)
            mostly = (weights > 0) & (inside > weights / 2)
            out[var] = np.flatnonzero(mostly.ravel()).tolist()
    return out


def region_label(rid: str) -> str:
    return next(r["label"] for r in REGIONS if r["id"] == rid)


def build_blocks(vars_=tuple(v for v in RECORDED if COMPARABLE[v] is not False)) -> dict:
    manifest = json.loads((SURFACE / "manifest.json").read_text())
    assert "series" in manifest, "run `python -m oceanpipe.surface series` first"
    grid = load_grid()
    fine_block = manifest["series"]["blockSize"]
    assert BLOCK % fine_block == 0
    factor = BLOCK // fine_block
    fine_weights = water_counts(grid.water, fine_block)
    coarse_weights = water_counts(grid.water, BLOCK)
    br, bc = coarse_weights.shape
    start = dt.date.fromisoformat(manifest["start"])
    keep = np.arange(0, manifest["dayCount"], EVERY)
    out: dict = {
        "title": "Daily surface means of 32 x 32-cell blocks, 2013-2024, every second day",
        "model": manifest.get("model", "cas7_t0_x4b"),
        "block": BLOCK,
        "shape": [int(br), int(bc)],
        "start": start.isoformat(),
        "every": EVERY,
        "dayCount": int(len(keep)),
        "window": WINDOW,
        # Water cells per block, row-major: the weight of each block's mean
        "water": coarse_weights.ravel().tolist(),
        "path": "blocks/{var}.bin.gz",
        "layout": "block-major, delta-encoded per block",
        "comparable": {
            v: {**rule, "label": region_label(rule["except"])} if isinstance(rule, dict) else rule
            for v, rule in COMPARABLE.items()
        },
        "excluded": excluded_blocks(grid, coarse_weights),
        "variables": {},
    }
    total = 0
    for var in vars_:
        enc = Encoding(**manifest["variables"][var]["encoding"])
        fine, block = fine_series(var, manifest)
        assert block == fine_block
        values = enc.decode(fine[keep]).astype(np.float32)
        coarse = coarsen(values, fine_weights, factor)  # (days, br, bc)
        q = enc.encode(coarse).reshape(len(keep), -1).T.copy()  # block-major
        deltas = q.copy()
        deltas[:, 1:] = q[:, 1:] - q[:, :-1]
        total += write_gz(OUT / "blocks" / f"{var}.bin.gz", deltas.tobytes())
        out["variables"][var] = {"encoding": enc.to_json()}
        print(f"  {var}: {br} x {bc} blocks, {len(keep)} days", flush=True)
    write_json(OUT / "manifest.json", out)
    print(f"outlook blocks: {human(total)}")
    return out


# ------------------------------------------------------------------ check


def calendar_day(date: dt.date) -> int:
    """0..364 in a year without 29 February, which counts as the 28th
    (outlook.ts has the same)."""
    day = 28 if (date.month, date.day) == (2, 29) else date.day
    return (dt.date(2001, date.month, day) - dt.date(2001, 1, 1)).days


def in_window(days: np.ndarray, centre: int, window: int = WINDOW) -> np.ndarray:
    d = np.abs(days - centre)
    return np.minimum(d, 365 - d) <= window


def rank(sample: np.ndarray, value: float) -> float:
    """Percentile rank, 0-100, ties counted as half (outlook.ts has the same)."""
    return float(100 * ((sample < value).sum() + 0.5 * (sample == value).sum()) / sample.size)


def archive_means(dates: list[dt.date], workers: int = 8) -> dict:
    """Each archived forecast's first-day surface means over the preset
    regions, from its layers file (six times, four hours apart)."""
    from .forecast import Source, clean  # avoid an import cycle

    grid = load_grid()
    masks = region_masks(grid, REGIONS)

    def one(date):
        src = Source(date)
        try:
            out = {}
            for v in RECORDED:
                frames = [clean(grid.crop(src.frame("layers.nc", f"{v}_surface", s)), grid.water) for s in range(6)]
                mean = np.nanmean(np.stack(frames), axis=0)
                out[v] = {k: float(np.nanmean(mean[m])) for k, m in masks.items()}
            print(f"  {date}", flush=True)
            return date, out
        except Exception as e:  # not archived, or incomplete
            print(f"  {date}: {e}", flush=True)
            return date, None

    with ThreadPoolExecutor(workers) as pool:
        return {d: v for d, v in pool.map(one, dates) if v}


def check(every: int) -> None:
    manifest = json.loads((SURFACE / "manifest.json").read_text())
    rs = manifest["regionSeries"]
    start = dt.date.fromisoformat(manifest["start"])
    days = np.array([calendar_day(start + dt.timedelta(days=i)) for i in range(manifest["dayCount"])])
    first, last = dt.date(2025, 7, 15), dt.date.today() - dt.timedelta(days=1)
    dates = [first + dt.timedelta(days=d) for d in range(0, (last - first).days + 1, every)]
    archive = archive_means(dates)
    print(f"\n{len(archive)} archived forecasts. Expected if the models agree: 10% below the 10th")
    print("percentile, 10% above the 90th, median rank 50.\n")
    print("| Variable | Region | Below 10th | Above 90th | Median rank |")
    print("| --- | --- | ---: | ---: | ---: |")
    for var in RECORDED:
        enc = Encoding(**manifest["variables"][var]["encoding"])
        raw = np.frombuffer(gzip.decompress((SURFACE / rs["path"].replace("{var}", var)).read_bytes()), np.uint8)
        series = enc.decode(raw.reshape(manifest["dayCount"], len(rs["regions"])))
        for j, rid in enumerate(rs["regions"]):
            ranks = []
            for date, means in archive.items():
                sample = series[in_window(days, calendar_day(date)), j]
                ranks.append(rank(sample[np.isfinite(sample)], means[var][rid]))
            r = np.array(ranks)
            print(f"| {var} | {rid} | {np.mean(r < 10):.0%} | {np.mean(r > 90):.0%} | {np.median(r):.0f} |")


# --------------------------------------------------- daily forecast means


def daily_means(hours: list[float], frames: list[np.ndarray], days: int = 3) -> list[np.ndarray | None]:
    """The mean field of each 24 hours from the forecast's start. A day
    needs four or more frames and a frame within 4 hours of its end (the
    hindcast it is compared with is tidally averaged; four-hourly frames
    average most of the tide out)."""
    h = np.asarray(hours, dtype=float)
    out = []
    for d in range(days):
        inside = np.flatnonzero((h >= 24 * d) & (h < 24 * (d + 1)))
        if len(inside) >= 4 and h.max() >= 24 * (d + 1) - 4:
            with np.errstate(invalid="ignore"):
                stack = np.stack([frames[i] for i in inside])
                count = np.isfinite(stack).sum(axis=0)
                out.append(np.where(count > 0, np.nansum(stack, axis=0) / np.maximum(count, 1), np.nan))
        else:
            out.append(None)
    return out


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("step", choices=["blocks", "check"])
    parser.add_argument("--every", type=int, default=7, help="check: days between archived forecasts")
    args = parser.parse_args()
    if args.step == "blocks":
        build_blocks()
    else:
        check(args.every)


if __name__ == "__main__":
    main()
