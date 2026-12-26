"""The latest LiveOcean three-day forecast, hour by hour, for the Forecast
Explorer (app/interactive/ocean/forecast).

Every day LiveOcean runs a three-day forecast and publishes extractions of it
(see `lo_tools/post_argfun.copy_to_kopah` in github.com/parkermac/LO):

  https://s3.kopah.uw.edu/liveocean-share/f<YYYY.MM.DD>/
    surface.nc   salt, temp, zeta on the cas7 grid, hourly (73 times)
    layers.nc    temp, salt, phytoplankton, NO3, oxygen, PH, ARAG at the
                 surface, fixed depths and the bottom, every 4 hours (19)
    layers2.nc   the same on the nested Willapa Bay / Grays Harbor grid
                 (wgh2, ~200 m cells), surface to 50 m and the bottom

and a `<name>_done.txt` beside each file once it is complete. The files
appear between about 14:30 and 17:30 UTC. They are NetCDF4 with one
compressed chunk per time and variable, read here with range requests;
nothing is downloaded whole.

For each region, variable, level and time this writes one frame at the
grid's full resolution, quantized to a byte like the hindcast (common.py):

  forecast/<YYYY-MM-DD>/manifest.json
  forecast/<YYYY-MM-DD>/<region>/grid.json
  forecast/<YYYY-MM-DD>/<region>/<var>/<level>/<step>.bin.gz
  forecast/<YYYY-MM-DD>/<region>/depth.bin.gz
                                the model's sea floor (m), two bytes a cell,
                                for the cross-sections
  forecast/<YYYY-MM-DD>/full/<var>/<level>/day<n>.bin.gz
                                each forecast day's mean, for the outlook
                                (outlook.py, DAILY below)
  forecast/<YYYY-MM-DD>/moorings.json
                                sea level and wind at the forecast movies'
                                moorings (moorings.py)
  forecast/<YYYY-MM-DD>/digest.json
                                the forecast summed up for every named water
                                (digest.py)
  forecast/latest.json          which forecast is newest (written last)

Forecasts older than --keep days are deleted. A forecast whose manifest
exists is complete and is not written again (unless --force), so the job
can run more than once a day: the run that finds a new forecast writes it.

Usage:
  uv run --group pipeline python -m oceanpipe.forecast
      [--date 2026-12-21] [--regions full,wgh] [--vars temp,salt]
      [--steps 3] [--workers 12] [--keep 4] [--force]
"""

from __future__ import annotations

import argparse
import datetime as dt
import os
import shutil
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path

import fsspec
import h5py
import numpy as np
import requests

from .common import FILL_THRESHOLD, OUT_DIR, Encoding, Grid, human, load_grid, write_gz, write_json
from .outlook import daily_means
from .regions import REGIONS, region_masks, regions_json
from .sections import Encoding16, shuffle16
from .surface import VARIABLES as SURFACE_VARIABLES

SHARE_URL = "https://s3.kopah.uw.edu/liveocean-share/"
OUT = OUT_DIR / "forecast"

# One byte per value, as in the hindcast; the new quantities get ranges that
# hold every value seen in the forecasts (steps: zeta 3 cm, pH 0.008,
# aragonite 0.014).
VARIABLES: dict[str, Encoding] = {
    **SURFACE_VARIABLES,
    "zeta": Encoding(min=-4.0, max=4.0),
    "PH": Encoding(min=6.6, max=8.6),
    "ARAG": Encoding(min=0.0, max=3.5),
}

# Hourly, from surface.nc (the whole region only)
HOURLY = ("temp", "salt", "zeta")
# Every 4 hours, from layers.nc / layers2.nc
LAYERED = ("temp", "salt", "oxygen", "phytoplankton", "NO3", "PH", "ARAG")

# Colour ranges centred on a value, so that value is the neutral colour
CENTRED = {"zeta": 0.0}

# Daily mean fields for the outlook: the surface variables it ranks against
# the hindcast and the ones it judges by a threshold (corrosive water,
# hypoxic bottom water)
DAILY = {
    "temp": ("surface",),
    "salt": ("surface",),
    "oxygen": ("surface", "bottom"),
    "phytoplankton": ("surface",),
    "NO3": ("surface",),
    "PH": ("surface",),
    "ARAG": ("surface",),
}

# The sea floor under the cross-sections, to 6 cm: in one byte it would be
# metres off in the shallows, where a section is at its most detailed
DEPTH = Encoding16(0.0, 4000.0)

# Tide gauges whose sea level is drawn along the time strip
TIDE_STATIONS = [
    {"id": "seattle", "label": "Seattle", "lat": 47.6026, "lon": -122.3393},
    {"id": "tokepoint", "label": "Toke Point, Willapa Bay", "lat": 46.7075, "lon": -123.9669},
]

WGH_REGIONS = [
    {"id": "all", "label": "Whole map", "box": None},
    {
        "id": "grays",
        "label": "Grays Harbor",
        "box": {"south": 46.84, "north": 47.06, "west": -124.13, "east": -123.75},
    },
    {
        "id": "willapa",
        "label": "Willapa Bay",
        "box": {"south": 46.36, "north": 46.76, "west": -124.07, "east": -123.75},
    },
    {
        "id": "coast",
        "label": "Coastal ocean",
        "box": {"south": 46.35, "north": 47.1, "west": -124.4, "east": -124.15},
    },
]


@dataclass
class Region:
    id: str
    label: str
    file: str  # layers file
    levels: list[str]
    hourly: bool  # also has surface.nc
    # Further depths of the layers file, written for the cross-sections that a
    # reader draws (lib/ocean/draw-section.ts) and not offered as maps
    between: list[str]
    regions: list[dict] = field(default_factory=list)


REGIONS_ = {
    "full": Region(
        id="full",
        label="Oregon to Vancouver Island",
        file="layers.nc",
        # These show the surface layer, the pycnocline and the deep inflow
        levels=["surface", "10", "30", "100", "bottom"],
        hourly=True,
        between=["20", "50", "500", "1000", "1500", "2000", "2500"],
        regions=REGIONS,
    ),
    "wgh": Region(
        id="wgh",
        label="Willapa Bay & Grays Harbor",
        file="layers2.nc",
        levels=["surface", "10", "30", "bottom"],
        hourly=False,
        between=["20", "50"],
        regions=WGH_REGIONS,
    ),
}

# ------------------------------------------------------------------ source


def folder(date: dt.date) -> str:
    return f"f{date:%Y.%m.%d}/"


def is_done(date: dt.date, name: str, session: requests.Session | None = None) -> bool:
    """Whether LiveOcean has finished uploading `name` (e.g. surface.nc)."""
    url = SHARE_URL + folder(date) + name.replace(".nc", "_done.txt")
    try:
        return (session or requests).head(url, timeout=30).status_code == 200
    except requests.RequestException:
        return False


def newest_complete(today: dt.date, needed: list[str], look_back: int = 3, done=is_done) -> dt.date | None:
    """The newest forecast, today or up to `look_back` days before, whose
    files are all uploaded."""
    for back in range(look_back + 1):
        date = today - dt.timedelta(days=back)
        if all(done(date, name) for name in needed):
            return date
    return None


class Source:
    """One h5py handle per thread and file: h5py handles are not safe to
    share between threads, and each read is a few range requests."""

    def __init__(self, date: dt.date):
        self.base = SHARE_URL + folder(date)
        self.local = threading.local()

    def open(self, name: str) -> h5py.File:
        files = self.local.__dict__.setdefault("files", {})
        if name not in files:
            handle = fsspec.open(self.base + name, block_size=2**20, cache_type="blockcache").open()
            files[name] = h5py.File(handle, "r")
        return files[name]

    def frame(self, name: str, dataset: str, step: int) -> np.ndarray:
        return np.asarray(self.open(name)[dataset][step], dtype=np.float32)


# ------------------------------------------------------------------ frames


def clean(values: np.ndarray, water: np.ndarray) -> np.ndarray:
    """NaN for land, fill values and anything not finite. Sea level has no
    fill value on land (it reads -3.5 there), hence the mask."""
    v = np.asarray(values, dtype=np.float32)
    bad = ~water | ~np.isfinite(v) | (np.abs(v) > FILL_THRESHOLD)
    return np.where(bad, np.nan, v)


def colour_range(frames: list[np.ndarray], var: str) -> list[float] | None:
    """2nd-98th percentile of a sample of every frame: the default colours,
    fitted to this forecast (winter phytoplankton is a tenth of summer's)."""
    sample = np.concatenate([f[::7, ::7].ravel() for f in frames])
    sample = sample[np.isfinite(sample)]
    if sample.size < 10:
        return None
    lo, hi = (float(x) for x in np.percentile(sample, [2, 98]))
    if var in CENTRED:
        c = CENTRED[var]
        half = max(abs(lo - c), abs(hi - c), 1e-6)
        return [c - half, c + half]
    return [lo, hi] if hi > lo else [lo, lo + 1e-6]


def frame_path(out: Path, region: str, var: str, level: str, step: int) -> Path:
    return out / region / var / level / f"{step:02d}.bin.gz"


def daily_path(out: Path, region: str, var: str, level: str, day: int) -> Path:
    return out / region / var / level / f"day{day}.bin.gz"


def nearest_water(grid: Grid, lat: float, lon: float) -> tuple[int, int]:
    """The water cell whose centre is nearest a point (in degrees, with
    longitude scaled for latitude)."""
    rows, cols = np.nonzero(grid.water)
    d = (grid.lat[rows] - lat) ** 2 + ((grid.lon[cols] - lon) * np.cos(np.radians(lat))) ** 2
    k = int(np.argmin(d))
    return int(rows[k]), int(cols[k])


def grid_from_file(f: h5py.File) -> Grid:
    """A nested grid from a layers file. LiveOcean's grids are plaid, which
    the site relies on (lib/ocean/grid.ts)."""
    lon2 = f["lon_rho"][:]
    lat2 = f["lat_rho"][:]
    assert np.ptp(lon2, axis=0).max() == 0 and np.ptp(lat2, axis=1).max() == 0, "grid is not plaid"
    return Grid(
        native_shape=lon2.shape,
        row_start=0,
        col_start=0,
        lat=lat2[:, 0],
        lon=lon2[0],
        depth=f["h"][:].astype(np.float32),
        water=f["mask_rho"][:] > 0,
    )


def hours_since(times: np.ndarray, start: float) -> list[float]:
    return [round(float(t - start) / 3600, 3) for t in times]


# ------------------------------------------------------------------ build


def jobs_for(region: Region, vars_: list[str]) -> list[tuple[str, str, str, str]]:
    """(var, level, source file, dataset) for every series in a region."""
    jobs = []
    for var in vars_:
        if region.hourly and var in HOURLY:
            jobs.append((var, "surface", "surface.nc", var))
        for level in region.levels:
            if var in LAYERED and not (region.hourly and var in HOURLY and level == "surface"):
                jobs.append((var, level, region.file, f"{var}_{level}"))
    return jobs


def section_levels(region: Region) -> list[str]:
    """Every depth that a cross-section is made from, from the surface down."""
    return ["surface", *sorted({*region.levels, *region.between} - {"surface", "bottom"}, key=int), "bottom"]


def between_jobs(region: Region, vars_: list[str]) -> list[tuple[str, str]]:
    """(var, level) for the frames only the cross-sections use."""
    return [(var, level) for var in vars_ if var in LAYERED for level in region.between]


def build(
    date: dt.date,
    region_ids: list[str],
    vars_: list[str],
    workers: int,
    out: Path,
    max_steps: int | None = None,
) -> dict:
    src = Source(date)
    day = out / date.isoformat()
    t0 = time.time()
    manifest: dict = {
        "title": "LiveOcean three-day forecast",
        "model": "LiveOcean cas7_t2_x11b forecast",
        "date": date.isoformat(),
        "source": src.base,
        "variables": {v: {"encoding": VARIABLES[v].to_json()} for v in vars_},
        "path": "{region}/{var}/{level}/{step}.bin.gz",
        "regions": {},
    }
    start = None
    total_bytes = 0
    tide_grid = None
    daily: dict = {}

    with ThreadPoolExecutor(workers) as pool:
        for rid in region_ids:
            region = REGIONS_[rid]
            f = src.open(region.file)
            times = f["ocean_time"][:]
            start = start if start is not None else float(times[0])
            if rid == "full":
                grid = load_grid()
                assert tuple(grid.native_shape) == f["lon_rho"].shape, "forecast and hindcast grids differ"
                tide_grid = grid
            else:
                grid = grid_from_file(f)
            masks = region_masks(grid, region.regions)
            write_json(day / rid / "grid.json", {**grid.to_json(), "regions": regions_json(region.regions)})

            series: dict = {}
            for var, level, name, dataset in jobs_for(region, vars_):
                ftimes = src.open(name)["ocean_time"][:]
                steps = list(range(len(ftimes)))[:max_steps]
                enc = VARIABLES[var]

                def one(step: int, name=name, dataset=dataset, var=var, level=level, enc=enc):
                    native = src.frame(name, dataset, step)
                    values = clean(grid.crop(native), grid.water)
                    size = write_gz(frame_path(day, rid, var, level, step), enc.encode(values).tobytes())
                    return values, size

                results = list(pool.map(one, steps))
                frames = [v for v, _ in results]
                size = sum(s for _, s in results)
                # Each day's mean field, for the outlook (outlook.py)
                if rid == "full" and level in DAILY.get(var, ()):
                    for d, mean in enumerate(daily_means(hours_since(ftimes[steps], start), frames)):
                        if mean is not None:
                            size += write_gz(daily_path(day, rid, var, level, d), enc.encode(mean).tobytes())
                            daily.setdefault(var, {}).setdefault(level, []).append(d)
                total_bytes += size
                series.setdefault(var, {})[level] = {
                    "hours": hours_since(ftimes[steps], start),
                    "range": colour_range(frames, var),
                    # Area averages for the labels on the map
                    "regions": {
                        k: [None if not np.any(np.isfinite(fr[m])) else float(np.nanmean(fr[m])) for fr in frames]
                        for k, m in masks.items()
                    },
                }
                print(
                    f"  {rid} {var} {level}: {len(steps)} frames, {human(size)} ({time.time() - t0:.0f} s)",
                    flush=True,
                )

            steps = list(range(len(times)))[:max_steps]
            jobs = [(var, level, step) for var, level in between_jobs(region, vars_) for step in steps]

            def deeper(job: tuple[str, str, int]) -> int:
                var, level, step = job
                values = clean(grid.crop(src.frame(region.file, f"{var}_{level}", step)), grid.water)
                return write_gz(frame_path(day, rid, var, level, step), VARIABLES[var].encode(values).tobytes())

            size = sum(pool.map(deeper, jobs))
            size += write_gz(
                day / rid / "depth.bin.gz", shuffle16(DEPTH.encode(np.where(grid.water, grid.depth, np.nan)))
            )
            total_bytes += size
            print(f"  {rid} for cross-sections: {len(jobs)} frames, {human(size)}", flush=True)

            manifest["regions"][rid] = {
                "label": region.label,
                "grid": f"{rid}/grid.json",
                "shape": list(grid.shape),
                "levels": region.levels,
                "series": series,
                "sections": {
                    "levels": section_levels(region),
                    # Of the layers file; a surface that is hourly has these too
                    "hours": hours_since(times[steps], start),
                    "depth": {"file": f"{rid}/depth.bin.gz", "encoding": DEPTH.to_json()},
                },
            }

    # Sea level at the tide stations, from the hourly whole-region file
    if tide_grid is not None and "zeta" in vars_:
        z = src.open("surface.nc")["zeta"]
        n = len(z) if max_steps is None else min(max_steps, len(z))
        manifest["tides"] = []
        for st in TIDE_STATIONS:
            r, c = nearest_water(tide_grid, st["lat"], st["lon"])
            col = z[:n, tide_grid.row_start + r, tide_grid.col_start + c]
            manifest["tides"].append({**st, "values": [round(float(v), 3) for v in col]})

    manifest["start"] = dt.datetime.fromtimestamp(start, dt.timezone.utc).isoformat().replace("+00:00", "Z")
    # Daily means for the outlook: which exist, and the path
    manifest["daily"] = {"path": "{region}/{var}/{level}/day{day}.bin.gz", "region": "full", "series": daily}
    manifest["bytes"] = total_bytes
    # Last: a forecast with a manifest is complete
    write_json(day / "manifest.json", manifest)
    print(f"forecast {date}: {human(total_bytes)} in {time.time() - t0:.0f} s", flush=True)
    return manifest


def write_latest(out: Path, date: dt.date) -> None:
    write_json(out / "latest.json", {"date": date.isoformat(), "manifest": f"{date.isoformat()}/manifest.json"})


def prune(out: Path, keep: int, newest: dt.date) -> list[str]:
    """Delete forecasts more than `keep` days older than the newest."""
    removed = []
    if not out.exists():
        return removed
    for d in sorted(out.iterdir()):
        try:
            date = dt.date.fromisoformat(d.name)
        except ValueError:
            continue
        if d.is_dir() and (newest - date).days >= keep:
            shutil.rmtree(d)
            removed.append(d.name)
    return removed


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--date", default=None, help="forecast date (default: the newest complete one)")
    parser.add_argument("--regions", default=",".join(REGIONS_))
    parser.add_argument("--vars", default=",".join(VARIABLES))
    parser.add_argument("--steps", type=int, default=None, help="only the first N times (for a quick test)")
    parser.add_argument("--workers", type=int, default=12)
    parser.add_argument("--keep", type=int, default=4, help="days of forecasts to keep")
    parser.add_argument("--out", type=Path, default=OUT)
    parser.add_argument("--force", action="store_true", help="rewrite a forecast that is already there")
    args = parser.parse_args()

    region_ids = args.regions.split(",")
    needed = sorted({"surface.nc"} | {REGIONS_[r].file for r in region_ids})
    if args.date:
        date = dt.date.fromisoformat(args.date)
    else:
        date = newest_complete(dt.datetime.now(dt.timezone.utc).date(), needed)
        if date is None:
            raise SystemExit(f"no complete forecast in the last few days ({', '.join(needed)})")

    if (args.out / date.isoformat() / "manifest.json").exists() and not args.force:
        print(f"forecast {date} is already there")
    else:
        build(date, region_ids, args.vars.split(","), args.workers, args.out, args.steps)
    # Sea level and wind at the movies' moorings (moorings.py). Not needed
    # for the rest, so a weather service that is down fails only this.
    if args.force or not (args.out / date.isoformat() / "moorings.json").exists():
        from . import moorings

        try:
            moorings.build(date, moorings.start_of(args.out, date), args.out)
        except Exception as e:  # noqa: BLE001
            print(f"no moorings for {date}: {e}", flush=True)
    # What it says about every named water, for the assistant (digest.py). A
    # forecast is not published without it: the one before stays the latest.
    if args.force or not (args.out / date.isoformat() / "digest.json").exists():
        from . import digest

        digest.write(args.out / date.isoformat())
    # Point at it only if it is complete and newer than what is there
    latest = args.out / "latest.json"
    current = None
    if latest.exists():
        import json

        current = dt.date.fromisoformat(json.loads(latest.read_text())["date"])
    if current is None or date >= current:
        write_latest(args.out, date)
    for name in prune(args.out, args.keep, max(date, current or date)):
        print(f"deleted forecast {name}")


if __name__ == "__main__":
    os.environ.setdefault("HDF5_USE_FILE_LOCKING", "FALSE")
    main()
