"""Daily surface fields at half resolution, 2013-2024, for smooth playback
in the surface explorer.

The explorer reads single days straight from the model's files (see
surface.py): ~1.1 MB a day, which is fine for looking at one day and far too
much to play through. This step prerenders what playback draws instead: for
every variable and calendar month, one file with that month's daily fields

  * at half the site grid's resolution: each coarse cell is the mean of the
    water cells in its 2 x 2 block (NO_DATA where all four are land),
  * quantized to one byte with the variable's encoding from surface.py,
  * day-major (the whole first day, then the next, ...), every day after
    the first stored as its change from the day before (mod 256),
  * gzipped: 0.5-1.2 MB a month.

Writes to <OUT_DIR>/surface/frames/:
  manifest.json                   shape, encodings, months, which files exist
  <variable>/<YYYY-MM>.bin.gz     one month of daily frames

Needs `surface index` to have run. Streams every day of every variable
(about 24 GB, never stored). Resumable: a month whose file exists is
skipped, and the manifest lists the files that exist, so an interrupted run
leaves a usable result and the next run carries on (also in the Cloud Run
job, where the output bucket outlives the run). `--force` rewrites.

Usage:
  uv run --group pipeline python -m oceanpipe.surface_frames
      [--vars temp,salt] [--months 2015-01:2015-12] [--workers 12] [--force]
"""

from __future__ import annotations

import argparse
import datetime as dt
import gzip
import os
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

from .common import OUT_DIR, Encoding, human, load_grid, write_gz, write_json
from .surface import VARIABLES, _load_index, _read_manifest, block_means, fetch_day

OUT = OUT_DIR / "surface" / "frames"

# Cells per coarse cell side. Half resolution is ~1 km in Puget Sound; the
# site blends between cells and between days, and shows the full-resolution
# day as soon as playback stops.
FACTOR = 2


def month_table(start: dt.date, day_count: int) -> list[dict]:
    """The calendar months of a record of `day_count` days from `start`:
    each one's id (YYYY-MM), the index of its first day in the record and
    how many of its days the record holds."""
    months = []
    day = 0
    while day < day_count:
        date = start + dt.timedelta(days=day)
        following = dt.date(date.year + date.month // 12, date.month % 12 + 1, 1)
        days = min((following - date).days, day_count - day)
        months.append({"id": f"{date.year}-{date.month:02d}", "day": day, "days": days})
        day += days
    return months


def half_resolution(field: np.ndarray, enc: Encoding) -> np.ndarray:
    """One cropped field (NaN = land) as coarse bytes."""
    return enc.encode(block_means(field, FACTOR))


def delta_frames(frames: np.ndarray) -> np.ndarray:
    """Day-to-day differences (mod 256) along the first axis: the first
    frame is kept, each later one is its change from the frame before.
    Lossless; the files come out 10-15% smaller."""
    out = frames.copy()
    out[1:] = frames[1:] - frames[:-1]  # uint8 arithmetic wraps
    return out


def undelta_frames(deltas: np.ndarray) -> np.ndarray:
    return np.cumsum(deltas, axis=0, dtype=np.uint64).astype(np.uint8)


def month_bytes(frames: np.ndarray) -> bytes:
    """A month file's contents before gzip, from (days, rows, cols) bytes."""
    return delta_frames(frames).tobytes()


def read_month(path: Path, shape: tuple[int, int]) -> np.ndarray:
    """What the site's reader (lib/ocean/surface-frames.ts) gets: (days, rows, cols) bytes."""
    data = np.frombuffer(gzip.decompress(path.read_bytes()), np.uint8)
    return undelta_frames(data.reshape(-1, *shape))


def month_path(out: Path, var: str, month: str) -> Path:
    return out / var / f"{month}.bin.gz"


def write_manifest(out: Path, surface: dict, shape: tuple[int, int], full_shape: tuple[int, int]) -> dict:
    """Describe the files that exist under `out` (not only this run's)."""
    months = month_table(dt.date.fromisoformat(surface["start"]), surface["dayCount"])
    manifest = {
        "title": "Daily surface fields at half resolution, for playback",
        "model": surface["model"],
        "start": surface["start"],
        "dayCount": surface["dayCount"],
        "factor": FACTOR,
        "shape": list(shape),
        "fullShape": list(full_shape),
        "layout": "day-major",
        "delta": True,
        "path": "{var}/{month}.bin.gz",
        "months": months,
        "variables": {
            var: {
                "encoding": enc.to_json(),
                "months": [m["id"] for m in months if month_path(out, var, m["id"]).exists()],
            }
            for var, enc in VARIABLES.items()
        },
    }
    write_json(out / "manifest.json", manifest)
    return manifest


def _select(months: list[dict], only: str | None) -> list[dict]:
    if not only:
        return months
    first, _, last = only.partition(":")
    return [m for m in months if first <= m["id"] <= (last or first)]


def build(vars_: list[str], only: str | None, workers: int, force: bool, out: Path = OUT) -> None:
    surface = _read_manifest()
    assert surface, "run `surface index` first"
    grid = load_grid()
    shape = tuple(-(-n // FACTOR) for n in grid.shape)
    months = _select(month_table(dt.date.fromisoformat(surface["start"]), surface["dayCount"]), only)

    for var in vars_:
        enc = VARIABLES[var]
        index = _load_index(var)
        todo = [m for m in months if force or not month_path(out, var, m["id"]).exists()]
        print(f"{var}: {len(todo)} months to write ({len(months) - len(todo)} already there)", flush=True)
        t0 = time.time()
        total = 0

        def frame(day: int) -> np.ndarray:
            return half_resolution(grid.crop(fetch_day(surface, index, day)), enc)

        with ThreadPoolExecutor(workers) as pool:
            for i, m in enumerate(todo):
                frames = np.stack(list(pool.map(frame, range(m["day"], m["day"] + m["days"]))))
                path = month_path(out, var, m["id"])
                # Under another name until it is whole: a file that exists is
                # taken as done.
                partial = path.with_name(path.name + ".part")
                size = write_gz(partial, month_bytes(frames))
                assert np.array_equal(read_month(partial, shape), frames), (var, m["id"])
                os.replace(partial, path)
                total += size
                rate = (time.time() - t0) / (i + 1)
                print(
                    f"  {var} {m['id']}: {human(size)} ({rate:.1f} s a month, ~{(len(todo) - i - 1) * rate / 60:.0f} min left)",
                    flush=True,
                )
                if (i + 1) % 12 == 0:
                    write_manifest(out, surface, shape, grid.shape)
        if todo:
            print(f"{var}: wrote {len(todo)} months, {human(total)}, in {time.time() - t0:.0f} s", flush=True)
        write_manifest(out, surface, shape, grid.shape)

    manifest = write_manifest(out, surface, shape, grid.shape)
    have = {v: len(d["months"]) for v, d in manifest["variables"].items()}
    print(f"frames manifest: {have} of {len(manifest['months'])} months")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--vars", default=",".join(VARIABLES))
    parser.add_argument("--months", default=None, help="one month or a range: 2015-01 or 2015-01:2015-12")
    parser.add_argument("--workers", type=int, default=12)
    parser.add_argument("--force", action="store_true", help="rewrite months that already have a file")
    args = parser.parse_args()
    build(args.vars.split(","), args.months, args.workers, args.force)


if __name__ == "__main__":
    main()
