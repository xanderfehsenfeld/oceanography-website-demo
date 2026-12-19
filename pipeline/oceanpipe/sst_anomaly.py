"""Monthly sea-surface temperature anomalies, 2014-2024 ("The Blob" explorer).

anomaly(year, month) = monthly mean SST - climatological SST for that month,
both from the surface layer of the cas7_t0_x4b monthly files.

Writes to <OUT_DIR>/:
  grid.json                       cropped grid coordinates + preset regions
  sst-anomaly/manifest.json       months, encodings, region-average series
  sst-anomaly/anomaly/<year>.bin.gz   12 frames per year
  sst-anomaly/climatology.bin.gz      12 frames (Jan..Dec)

Usage: uv run --project pipeline python -m oceanpipe.sst_anomaly
"""

from __future__ import annotations

import argparse
import time
from concurrent.futures import ProcessPoolExecutor

import numpy as np

from .common import FILL_THRESHOLD, OUT_DIR, Encoding, Grid, human, load_grid, open_remote, write_gz, write_json
from .regions import region_masks, region_means, regions_json

YEARS = range(2014, 2025)
ANOMALY = Encoding(min=-5.0, max=5.0)  # 0.04 °C steps
TEMPERATURE = Encoding(min=-2.0, max=26.0)  # 0.11 °C steps

_grid: Grid | None = None


def _init(grid: Grid) -> None:
    global _grid
    _grid = grid


def surface_temp(path: str) -> np.ndarray:
    assert _grid is not None
    f = open_remote(path)
    # temp is (time, s_rho, eta, xi); the last s_rho level is the surface.
    raw = f["temp"][0, -1, _grid.rows, _grid.cols].astype(np.float32)
    return np.where(np.abs(raw) > FILL_THRESHOLD, np.nan, raw)


def write_grid(grid: Grid) -> None:
    write_json(OUT_DIR / "grid.json", {**grid.to_json(), "regions": regions_json()})


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--workers", type=int, default=6)
    args = parser.parse_args()

    t0 = time.time()
    grid = load_grid()
    write_grid(grid)
    print(f"grid {grid.shape}, {int(grid.water.sum())} water cells")
    masks = region_masks(grid)

    clim_paths = [f"climatologies/monthly_clim_{m:02d}.nc" for m in range(1, 13)]
    mean_paths = [f"averages/monthly_mean_{y}_{m:02d}.nc" for y in YEARS for m in range(1, 13)]

    with ProcessPoolExecutor(args.workers, initializer=_init, initargs=(grid,)) as pool:
        clim = list(pool.map(surface_temp, clim_paths))
        print(f"climatology read ({time.time() - t0:.0f}s)")
        means = []
        for i, field in enumerate(pool.map(surface_temp, mean_paths)):
            means.append(field)
            if (i + 1) % 12 == 0:
                print(f"  {mean_paths[i]} ({time.time() - t0:.0f}s)")

    out = OUT_DIR / "sst-anomaly"
    total = write_gz(out / "climatology.bin.gz", b"".join(TEMPERATURE.encode(c).tobytes() for c in clim))

    files = []
    series = {k: {"anomaly": [], "temperature": []} for k in masks}
    for yi, year in enumerate(YEARS):
        frames = []
        for m in range(12):
            temp = means[yi * 12 + m]
            anomaly = temp - clim[m]
            frames.append(ANOMALY.encode(anomaly).tobytes())
            for k, v in region_means(anomaly, masks).items():
                series[k]["anomaly"].append(v)
            for k, v in region_means(temp, masks).items():
                series[k]["temperature"].append(v)
        name = f"anomaly/{year}.bin.gz"
        total += write_gz(out / name, b"".join(frames))
        files.append(name)

    all_anoms = np.concatenate([(means[i] - clim[i % 12])[grid.water] for i in range(len(means))])
    clipped = np.mean(np.abs(all_anoms) > ANOMALY.max)
    print(f"anomaly range {np.nanmin(all_anoms):.2f}..{np.nanmax(all_anoms):.2f}, {clipped:.4%} of values clipped")

    write_json(
        out / "manifest.json",
        {
            "title": "Monthly sea-surface temperature anomaly",
            "model": "cas7_t0_x4b",
            "sources": {"means": "averages/monthly_mean_YYYY_MM.nc", "climatology": "climatologies/monthly_clim_MM.nc"},
            "units": "°C",
            "start": {"year": YEARS[0], "month": 1},
            "monthCount": len(means),
            "framesPerFile": 12,
            "anomaly": {"encoding": ANOMALY.to_json(), "files": files},
            "climatology": {"encoding": TEMPERATURE.to_json(), "file": "climatology.bin.gz"},
            "regionSeries": series,
        },
    )
    print(f"wrote {human(total)} of frames to {out} in {time.time() - t0:.0f}s")


if __name__ == "__main__":
    main()
