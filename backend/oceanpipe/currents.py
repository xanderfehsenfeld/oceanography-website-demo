"""Monthly-mean surface currents, 2014-2024 (the animated currents page).

The top layer of `u` and `v` from the cas7_t0_x4b monthly-mean files,
averaged from the cell faces to the cell centres, as eastward and northward
components, for each month and for the 12 climatological months (the mean
of the 11 Januaries, and so on).

Writes to <OUT_DIR>/:
  grid.json                  cropped grid coordinates (as sst_anomaly does)
  currents/manifest.json     months, encoding, speed statistics
  currents/<year>.bin.gz     12 frames per year
  currents/clim.bin.gz       12 frames: the climatological months

A frame is the eastward component of every cell, then the northward one,
one byte each (see `encode`).

These are monthly means: the tides, which are most of the instantaneous
current in the Salish Sea, average out, and what is left is the residual
circulation.

Cost: a 3-D variable is stored in 8 compressed chunks (2 in the vertical x
2 x 2 in the horizontal) and a chunk can only be read whole. The surface
is in the upper two-layer half, and the cropped grid touches all four
horizontal quarters: 4 chunks each of u and v, ~42 MB of each ~800 MB
file, by HTTP range request. Resumable: each month is cached in
backend/.cache/oceanpipe/currents as it arrives.

Usage: uv run --group pipeline python -m oceanpipe.currents [--months N]
"""

from __future__ import annotations

import argparse
import gzip
import os
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

import numpy as np

from .common import CACHE_DIR, FILL_THRESHOLD, NO_DATA, OUT_DIR, Grid, human, load_grid, open_remote, write_gz, write_json
from .hypoxia import YEARS, month_path
from .sections import face_mean, unrotated_axes
from .sst_anomaly import write_grid

OUT = OUT_DIR / "currents"

# One byte per component on a square-root scale: byte 127 is exactly zero,
# and a component of size v sits s = sqrt(|v| / MAX_SPEED) of the way from
# 127 to 0 (negative) or 254 (positive). Most monthly-mean currents are a
# few cm/s, while the Columbia River runs at over 2.5 m/s in a spring
# freshet; a linear byte over that range would step by 2.4 cm/s, turning a
# 3 cm/s current's direction by tens of degrees. On this scale the step is
# 0.4 cm/s at 2 cm/s, 0.9 at 10 and 2 at 50: the rounding error is at most
# 10% of the value above 2 cm/s and 2% at 50. Two bytes would double the
# files (the low byte is noise to gzip), and they are the largest the site
# loads.
MAX_SPEED = 3.0  # m/s; faster is clipped (nothing is: checked below)
ZERO = 127


def encode(component: np.ndarray) -> np.ndarray:
    """Bytes for one velocity component [m/s]; NaN (land) becomes 255."""
    with np.errstate(invalid="ignore"):
        s = np.sign(component) * np.sqrt(np.minimum(np.abs(component), MAX_SPEED) / MAX_SPEED)
    q = np.rint(ZERO + ZERO * s)
    return np.where(np.isfinite(q), q, NO_DATA).astype(np.uint8)


def decode(q: np.ndarray) -> np.ndarray:
    """Inverse of `encode` (lib/ocean/currents.ts does the same)."""
    s = (q.astype(np.float64) - ZERO) / ZERO
    return np.where(q == NO_DATA, np.nan, s * np.abs(s) * MAX_SPEED)


def step_at(v) -> float:
    """Size of one byte step at a component of size v [m/s]."""
    s = np.sqrt(np.abs(v) / MAX_SPEED)
    return MAX_SPEED * (2 * s + 1 / ZERO) / ZERO


def centre_velocity(u: np.ndarray, v: np.ndarray, water: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Eastward and northward velocity at the cell centres, NaN on land.

    `u` is (eta, xi - 1): u[j, i] is on the face between cells (j, i) and
    (j, i + 1). `v` is (eta - 1, xi): v[j, i] is between (j, i) and
    (j + 1, i). Land faces are NaN. The outermost cells have no face on the
    outside of the grid; like a land face, it counts as no flow."""
    west_east = np.pad(u, ((0, 0), (1, 1)), constant_values=np.nan)
    south_north = np.pad(v, ((1, 1), (0, 0)), constant_values=np.nan)
    east = face_mean(west_east[:, :-1], west_east[:, 1:])
    north = face_mean(south_north[:-1], south_north[1:])
    return np.where(water, east, np.nan), np.where(water, north, np.nan)


def frame_bytes(east: np.ndarray, north: np.ndarray) -> bytes:
    """One frame: every cell's eastward byte, then every cell's northward."""
    return encode(east).tobytes() + encode(north).tobytes()


def surface_chunk_bytes(dataset, level: int) -> tuple[int, int, int]:
    """(chunks holding `level`, their compressed bytes, bytes of all chunks)."""
    count = size = total = 0
    for k in range(dataset.id.get_num_chunks()):
        info = dataset.id.get_chunk_info(k)
        total += info.size
        if info.chunk_offset[1] <= level < info.chunk_offset[1] + dataset.chunks[1]:
            count += 1
            size += info.size
    return count, size, total


# ------------------------------------------------------------------ reading

_grid: Grid | None = None
_water: np.ndarray | None = None


def _init(grid: Grid, water: np.ndarray) -> None:
    global _grid, _water
    _grid, _water = grid, water


def _cache_path(year: int, month: int) -> Path:
    return CACHE_DIR / "currents" / f"surface_uv_{year}_{month:02d}.npz"


def _clean(a: np.ndarray) -> np.ndarray:
    return np.where(np.abs(a) > FILL_THRESHOLD, np.nan, a)


def read_surface(f, grid: Grid, water: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Cropped (east, north) at the cell centres from one open monthly file.
    u and v are (time, s_rho, eta, xi); s_rho runs bottom -> surface, so the
    last level is the layer at the sea surface."""
    east, north = centre_velocity(_clean(f["u"][0, -1]), _clean(f["v"][0, -1]), water)
    return east[grid.rows, grid.cols], north[grid.rows, grid.cols]


def fetch_month(ym: tuple[int, int]) -> tuple[int, int]:
    assert _grid is not None and _water is not None
    path = _cache_path(*ym)
    if not path.exists():
        east, north = read_surface(open_remote(month_path(*ym)), _grid, _water)
        path.parent.mkdir(parents=True, exist_ok=True)
        # Half precision is 0.05 cm/s or finer here, far below a byte step,
        # and halves the work files. Written under another name first, so an
        # interrupted run never leaves half a file that the next run would
        # trust.
        tmp = path.with_suffix(f".{os.getpid()}.tmp")
        with open(tmp, "wb") as out:
            np.savez(out, east=east.astype(np.float16), north=north.astype(np.float16))
        tmp.replace(path)
    return ym


# ----------------------------------------------------------------- checking

# Places where the direction of the mean surface flow is known, for the
# cross-check's printout: [name, lat, lon]
CHECK_POINTS = [
    ("Juan de Fuca mouth", 48.45, -124.60),
    ("Juan de Fuca, mid-strait", 48.25, -123.60),
    ("Admiralty Inlet", 48.15, -122.70),
    ("Puget Sound main basin", 47.70, -122.45),
    ("Washington shelf", 47.00, -124.60),
    ("Columbia mouth, 10 km off", 46.25, -124.20),
    ("North of the Columbia", 46.60, -124.25),
    ("South-west of the Columbia", 45.95, -124.45),
]


def read_frames(name: str, cells: int) -> np.ndarray:
    """A written file as (frames, 2, cells) bytes."""
    return np.frombuffer(gzip.decompress((OUT / name).read_bytes()), np.uint8).reshape(-1, 2, cells)


def check_against_source(grid: Grid, ym: tuple[int, int], frame: np.ndarray) -> float:
    """Compare a written frame with values read from the source a different
    way: the four faces of single cells, one plain h5py index each, with the
    face arithmetic written out. Prints the velocities and returns the
    largest difference in byte steps."""
    f = open_remote(month_path(*ym))
    level = f["u"].shape[1] - 1
    rows, cols = grid.shape
    worst = 0.0

    def face(name: str, r: int, c: int) -> float:
        d = f[name]
        if not (0 <= r < d.shape[2] and 0 <= c < d.shape[3]):
            return 0.0
        value = float(d[0, level, r, c])
        return 0.0 if abs(value) > FILL_THRESHOLD else value

    for name, lat, lon in CHECK_POINTS:
        j = int(np.abs(grid.lat - lat).argmin())
        i = int(np.abs(grid.lon - lon).argmin())
        if not grid.water[j, i]:
            print(f"  {name}: nearest cell is land, skipped")
            continue
        r, c = j + grid.row_start, i + grid.col_start
        east = 0.5 * (face("u", r, c - 1) + face("u", r, c))
        north = 0.5 * (face("v", r - 1, c) + face("v", r, c))
        k = j * cols + i
        got_e, got_n = float(decode(frame[0, k : k + 1])[0]), float(decode(frame[1, k : k + 1])[0])
        for truth, got in [(east, got_e), (north, got_n)]:
            worst = max(worst, abs(got - truth) / step_at(truth))
        speed = float(np.hypot(east, north))
        # compass bearing the water moves towards
        bearing = float(np.degrees(np.arctan2(east, north)) % 360)
        print(
            f"  {name} ({grid.lat[j]:.3f} N, {grid.lon[i]:.3f} E): east {100 * east:+.1f}, north {100 * north:+.1f} cm/s"
            f" = {100 * speed:.1f} cm/s towards {bearing:.0f} deg; written {100 * got_e:+.1f}, {100 * got_n:+.1f}"
        )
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
    cells = grid.shape[0] * grid.shape[1]

    months = [(y, m) for y in YEARS for m in range(1, 13)][: args.months]
    first = open_remote(month_path(*months[0]))
    # u is stored as east and v as north only on an unrotated grid
    unrotated_axes(first)
    s_rho = first["s_rho"][:]
    assert s_rho[0] < s_rho[-1] < 0, "s_rho is not bottom -> surface"
    level = len(s_rho) - 1
    water = first["mask_rho"][:] > 0
    assert (water[grid.rows, grid.cols] == grid.water).all(), "monthly file's land mask differs from the grid's"
    needed = 0
    for name in ("u", "v"):
        assert first[name].shape[1] == len(s_rho)
        n, size, total = surface_chunk_bytes(first[name], level)
        needed += size
        print(f"{name}: {n} of {first[name].id.get_num_chunks()} chunks hold the surface, {human(size)} of {human(total)}")
    print(
        f"grid {grid.shape}; surface is level {level} (s_rho {s_rho[level]:.4f}); "
        f"{human(needed)} per month, {human(needed * len(months))} for {len(months)} months"
    )

    todo = [ym for ym in months if not _cache_path(*ym).exists()]
    print(f"{len(todo)} months to fetch ({len(months) - len(todo)} cached)")
    with ProcessPoolExecutor(args.workers, initializer=_init, initargs=(grid, water)) as pool:
        for i, (y, m) in enumerate(pool.map(fetch_month, todo)):
            if (i + 1) % 12 == 0 or i + 1 == len(todo):
                print(f"  {i + 1}/{len(todo)}: {month_path(y, m)} ({time.time() - t0:.0f}s)", flush=True)

    files = []
    total = 0
    mean_speed = []
    largest = 0.0
    speeds = []
    whole_years = len(months) // 12
    sums = np.zeros((12, 2, *grid.shape), np.float64)
    for year in sorted({y for y, _ in months}):
        frames = []
        for ym in [ym for ym in months if ym[0] == year]:
            with np.load(_cache_path(*ym)) as month:
                east, north = month["east"].astype(np.float32), month["north"].astype(np.float32)
            assert np.isfinite(east[grid.water]).all() and np.isfinite(north[grid.water]).all(), ym
            assert np.isnan(east[~grid.water]).all(), ym
            largest = max(largest, float(np.nanmax(np.abs(east))), float(np.nanmax(np.abs(north))))
            speed = np.hypot(east, north)[grid.water]
            mean_speed.append(float(speed.mean()))
            speeds.append(speed[::7])
            if (ym[0] - months[0][0]) < whole_years:
                sums[ym[1] - 1, 0] += east
                sums[ym[1] - 1, 1] += north
            frames.append(frame_bytes(east, north))
        name = f"{year}.bin.gz"
        total += write_gz(OUT / name, b"".join(frames))
        files.append(name)
    # The scale's top is meant to be out of reach
    assert largest < MAX_SPEED, f"a component of {largest:.2f} m/s would be clipped at {MAX_SPEED}"

    # Climatological months, from whole years only. A mean of vectors: where
    # the flow reverses from year to year it is weaker than any one year's.
    climatology = None
    clim_speed = []
    if whole_years:
        clim = sums / whole_years
        clim_speed = [float(np.hypot(c[0], c[1])[grid.water].mean()) for c in clim]
        total += write_gz(OUT / "clim.bin.gz", b"".join(frame_bytes(c[0], c[1]) for c in clim))
        climatology = {"file": "clim.bin.gz", "frames": 12, "years": whole_years, "meanSpeed": clim_speed}

    p50, p90, p99 = (float(v) for v in np.percentile(np.concatenate(speeds), [50, 90, 99]))
    print(f"speed: median {100 * p50:.1f}, 90% below {100 * p90:.1f}, 99% below {100 * p99:.1f} cm/s; largest component {largest:.2f} m/s")

    write_json(
        OUT / "manifest.json",
        {
            "title": "Monthly mean surface currents",
            "model": "cas7_t0_x4b",
            "sources": {"means": "averages/monthly_mean_YYYY_MM.nc"},
            "units": "m/s",
            "layer": {"index": level, "s_rho": float(s_rho[level])},
            "start": {"year": months[0][0], "month": months[0][1]},
            "monthCount": len(months),
            "framesPerFile": 12,
            # per frame: the eastward bytes of every cell, then the northward
            "components": ["east", "north"],
            "encoding": {"scale": "signed-sqrt", "max": MAX_SPEED, "zero": ZERO, "noData": NO_DATA},
            "files": files,
            "climatology": climatology,
            "speed": {"p50": p50, "p90": p90, "p99": p99, "max": largest},
            # mean speed over all water cells, per month, for the time strip
            "meanSpeed": mean_speed,
        },
    )

    print("cross-check against the source, read face by face:")
    worst = 0.0
    for index in sorted({min(len(months) - 1, 0), min(len(months) - 1, 7)}):  # a January and an August
        y, m = months[index]
        print(f" {month_path(y, m)}")
        frame = read_frames(f"{y}.bin.gz", cells)[m - 1]
        worst = max(worst, check_against_source(grid, (y, m), frame))
    print(f"largest difference: {worst:.2f} byte steps")
    # Half a step from rounding to a byte, a little more from the half-
    # precision work files
    assert worst < 0.75, worst
    print(f"wrote {human(total)} of frames to {OUT} in {time.time() - t0:.0f}s")


if __name__ == "__main__":
    main()
