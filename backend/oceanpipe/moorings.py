"""Sea level and wind at the "moorings" of LiveOcean's forecast movies, for
the interactive versions of them (components/forecast-movie).

Each movie (LO/daymovie/dm_plot.py in github.com/parkermac/LO) marks one
point of its map, a mooring, and shows there:

  - the sea surface height through the three days, in the panel under the
    map (dm_pfun.plot_time_series), and
  - the wind, as an arrow in a circle whose radius is 10 or 20 knots
    (dm_pfun.add_wind).

Sea level comes from the forecast itself (surface.nc, hourly). The wind in
the movies is the model's own forcing (the UW WRF forecast), which is not
published, so the wind here is the National Weather Service's: its gridded
forecast at the mooring (api.weather.gov), and for the forecast's first
hours, which are already past when the NWS forecast is fetched, what a
nearby station measured. Each hour says which it is.

  forecast/<YYYY-MM-DD>/moorings.json

Usage:
  uv run --group pipeline python -m oceanpipe.moorings [--date 2026-12-22]
"""

from __future__ import annotations

import argparse
import datetime as dt
import math
import re
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import requests

from .common import load_grid, write_json

NWS = "https://api.weather.gov"
# The NWS asks for a User-Agent that names the application
USER_AGENT = "oceanpipe (LiveOcean forecast site)"
HOURS = 73
KMH = 1 / 3.6  # km/h to m/s

# The movies' moorings (dm_pfun.get_moor_info), and the stations whose
# measured wind stands in for the hours before the NWS forecast starts,
# nearest and most exposed first
MOORINGS = [
    {
        "id": "westport",
        "label": "off Grays Harbor",
        "lat": 47.0,
        "lon": -124.5,
        "knots": 20,
        "stations": ["46041", "WPTW1", "KHQM"],
    },
    {
        "id": "pugetsound",
        "label": "in Puget Sound off Edmonds",
        "lat": 47.86,
        "lon": -122.433,
        "knots": 10,
        "stations": ["WPOW1", "KPAE"],
    },
    {
        "id": "southsound",
        "label": "in South Sound",
        "lat": 47.31,
        "lon": -122.712,
        "knots": 10,
        "stations": ["KTIW", "KPWT"],
    },
    {
        "id": "willapa",
        "label": "off Willapa Bay",
        "lat": 46.6,
        "lon": -124.4,
        "knots": 20,
        "stations": ["TOKW1", "46041", "KAST"],
    },
    {
        "id": "wgh",
        "label": "off Willapa Bay",
        "lat": 46.6,
        "lon": -124.2,
        "knots": 20,
        "stations": ["TOKW1", "WPTW1", "KAST"],
    },
]

# ------------------------------------------------------------------ times

_DURATION = re.compile(r"P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$")


def parse_valid_time(text: str) -> tuple[float, float]:
    """NWS `validTime` ("2026-12-22T06:00:00+00:00/PT2H") as [start, end)
    in UTC seconds."""
    start, duration = text.split("/")
    m = _DURATION.match(duration)
    if not m:
        raise ValueError(f"unknown duration {duration!r}")
    days, hours, minutes = (int(g or 0) for g in m.groups())
    t0 = dt.datetime.fromisoformat(start).timestamp()
    return t0, t0 + days * 86400 + hours * 3600 + minutes * 60


def hourly(values: list[dict], start: float, hours: int) -> list[float | None]:
    """A gridded forecast's values (each holding for a span of time) at each
    hour from `start`."""
    out: list[float | None] = [None] * hours
    for item in values:
        if item.get("value") is None:
            continue
        a, b = parse_valid_time(item["validTime"])
        for h in range(hours):
            t = start + h * 3600
            if a <= t < b:
                out[h] = float(item["value"])
    return out


def to_uv(speed_kmh: float, direction: float) -> tuple[float, float]:
    """Wind speed and the direction it blows FROM (degrees) as the velocity
    it blows towards, east and north (m/s)."""
    s = speed_kmh * KMH
    a = math.radians(direction)
    return -s * math.sin(a), -s * math.cos(a)


def bin_observations(
    obs: list[dict], start: float, hours: int
) -> list[tuple[float, float] | None]:
    """Measured wind averaged (as vectors) over the half hour either side of
    each hour."""
    sums = [[0.0, 0.0, 0] for _ in range(hours)]
    for o in obs:
        p = o["properties"]
        speed = (p.get("windSpeed") or {}).get("value")
        direction = (p.get("windDirection") or {}).get("value")
        if speed is None:
            continue
        # A calm has no direction
        if direction is None:
            if speed > 0:
                continue
            direction = 0.0
        t = dt.datetime.fromisoformat(p["timestamp"]).timestamp()
        h = round((t - start) / 3600)
        if 0 <= h < hours and abs(t - (start + h * 3600)) <= 1800:
            u, v = to_uv(speed, direction)
            sums[h][0] += u
            sums[h][1] += v
            sums[h][2] += 1
    return [(u / n, v / n) if n else None for u, v, n in sums]


def fill_gaps(u: list, v: list, source: list, longest: int = 2) -> None:
    """Fill gaps of up to `longest` hours between two winds, linearly (a
    station that missed a report), in place. Filled hours keep the source of
    the hour before."""
    n = len(u)
    h = 0
    while h < n:
        if u[h] is not None:
            h += 1
            continue
        end = h
        while end < n and u[end] is None:
            end += 1
        if 0 < h and end < n and end - h <= longest:
            a, b = h - 1, end
            for k in range(h, end):
                w = (k - a) / (b - a)
                u[k] = u[a] + (u[b] - u[a]) * w
                v[k] = v[a] + (v[b] - v[a]) * w
                source[k] = source[a]
        h = end


# ------------------------------------------------------------------ fetch


class Nws:
    def __init__(self, session: requests.Session | None = None):
        self.session = session or requests.Session()
        self.session.headers.update(
            {"User-Agent": USER_AGENT, "Accept": "application/geo+json"}
        )

    def get(self, url: str, params: dict | None = None, tries: int = 4) -> dict:
        for i in range(tries):
            try:
                r = self.session.get(url, params=params, timeout=60)
                # The gridpoint service often fails once and then answers
                if r.status_code < 500:
                    r.raise_for_status()
                    return r.json()
            except requests.RequestException:
                if i == tries - 1:
                    raise
            time.sleep(2 * (i + 1))
        raise RuntimeError(f"no answer from {url}")


# Buoys have observations in the API but no station page
STATION_NAMES = {"46041": "Cape Elizabeth buoy"}


def station_name(nws: Nws, sid: str) -> str:
    if sid in STATION_NAMES:
        return STATION_NAMES[sid]
    try:
        return nws.get(f"{NWS}/stations/{sid}")["properties"].get("name") or sid
    except requests.RequestException, RuntimeError, KeyError:
        return sid


def wind_for(nws: Nws, mooring: dict, start: float, hours: int = HOURS) -> dict:
    """Hourly wind at a mooring: the NWS forecast where it has one, and
    measured wind before it starts (only for hours already past)."""
    point = nws.get(f"{NWS}/points/{mooring['lat']:.4f},{mooring['lon']:.4f}")[
        "properties"
    ]
    grid = nws.get(point["forecastGridData"])["properties"]
    speed = hourly(grid["windSpeed"]["values"], start, hours)
    direction = hourly(grid["windDirection"]["values"], start, hours)

    u: list[float | None] = [None] * hours
    v: list[float | None] = [None] * hours
    source: list[str | None] = [None] * hours
    for h in range(hours):
        if speed[h] is not None and direction[h] is not None:
            u[h], v[h] = to_uv(speed[h], direction[h])
            source[h] = "forecast"

    # The hours before the forecast, from the first station with most of them
    now = time.time()
    missing = [h for h in range(hours) if source[h] is None and start + h * 3600 <= now]
    station = None
    if missing:
        t0 = dt.datetime.fromtimestamp(start + (missing[0] - 1) * 3600, dt.timezone.utc)
        t1 = dt.datetime.fromtimestamp(
            start + (missing[-1] + 1) * 3600, dt.timezone.utc
        )
        for sid in mooring["stations"]:
            try:
                obs = nws.get(
                    f"{NWS}/stations/{sid}/observations",
                    {
                        "start": t0.isoformat().replace("+00:00", "Z"),
                        "end": t1.isoformat().replace("+00:00", "Z"),
                    },
                )["features"]
            except requests.RequestException, RuntimeError:
                continue
            binned = bin_observations(obs, start, hours)
            got = [h for h in missing if binned[h] is not None]
            if len(got) >= len(missing) / 2:
                for h in got:
                    u[h], v[h] = binned[h]
                    source[h] = "observed"
                station = {"id": sid, "name": station_name(nws, sid)}
                break

    fill_gaps(u, v, source)

    def r(x):
        return None if x is None else round(x, 2)

    return {
        "u": [r(x) for x in u],
        "v": [r(x) for x in v],
        "source": source,
        "forecast": {
            "office": grid.get("forecastOffice", "").rsplit("/", 1)[-1] or None,
            "updated": grid.get("updateTime"),
        },
        "station": station,
    }


def sea_level(
    date: dt.date,
    points: list[tuple[float, float]],
    hours: int = HOURS,
    workers: int = 8,
) -> list[list[float]]:
    """Hourly sea level (m) at the water cell nearest each point, from the
    forecast's surface.nc."""
    from .forecast import Source, nearest_water

    grid = load_grid()
    cells = [nearest_water(grid, lat, lon) for lat, lon in points]
    src = Source(date)
    n = min(hours, len(src.open("surface.nc")["zeta"]))

    def one(t: int) -> list[float]:
        frame = src.frame("surface.nc", "zeta", t)
        return [float(frame[grid.row_start + r, grid.col_start + c]) for r, c in cells]

    with ThreadPoolExecutor(workers) as pool:
        rows = list(pool.map(one, range(n)))
    return [[round(row[k], 3) for row in rows] for k in range(len(points))]


# ------------------------------------------------------------------ write


def build(date: dt.date, start: float, out: Path) -> dict:
    t0 = time.time()
    zeta = sea_level(date, [(m["lat"], m["lon"]) for m in MOORINGS])
    nws = Nws()
    result: dict = {
        "date": date.isoformat(),
        "start": dt.datetime.fromtimestamp(start, dt.timezone.utc)
        .isoformat()
        .replace("+00:00", "Z"),
        "hours": HOURS,
        "moorings": {},
    }
    for m, z in zip(MOORINGS, zeta):
        try:
            wind = wind_for(nws, m, start)
        except (requests.RequestException, RuntimeError, KeyError) as e:
            print(f"  no wind for {m['id']}: {e}", flush=True)
            wind = None
        result["moorings"][m["id"]] = {
            "label": m["label"],
            "lat": m["lat"],
            "lon": m["lon"],
            "knots": m["knots"],
            "zeta": z,
            "wind": wind,
        }
        have = sum(s is not None for s in (wind or {}).get("source", []))
        print(f"  mooring {m['id']}: sea level {len(z)} h, wind {have} h", flush=True)
    write_json(out / date.isoformat() / "moorings.json", result)
    print(f"moorings {date}: {time.time() - t0:.0f} s", flush=True)
    return result


def start_of(out: Path, date: dt.date) -> float:
    """The forecast's first hour, from its manifest, or midnight UTC."""
    import json

    manifest = out / date.isoformat() / "manifest.json"
    if manifest.exists():
        return dt.datetime.fromisoformat(
            json.loads(manifest.read_text())["start"].replace("Z", "+00:00")
        ).timestamp()
    return dt.datetime(
        date.year, date.month, date.day, tzinfo=dt.timezone.utc
    ).timestamp()


def main() -> None:
    from .forecast import OUT

    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--date", required=True, help="forecast date, e.g. 2026-12-22")
    parser.add_argument("--out", type=Path, default=OUT)
    args = parser.parse_args()
    date = dt.date.fromisoformat(args.date)
    build(date, start_of(args.out, date), args.out)


if __name__ == "__main__":
    import os

    os.environ.setdefault("HDF5_USE_FILE_LOCKING", "FALSE")
    main()
