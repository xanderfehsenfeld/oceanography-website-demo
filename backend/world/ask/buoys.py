"""What buoys in the water measure just now, from two feeds that need no key:

- the National Data Buoy Center's list of the newest reading of every station:
  the temperature near the surface,
- NANOOS, for the University of Washington's moorings: temperature, salinity
  and oxygen, some of them all the way down.

A feed that does not answer, and a buoy that has been silent for a while, give
nothing: the answer then does without."""

import csv
import math
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from functools import cache
from threading import Lock

import numpy as np
import requests
from django.utils import timezone

from . import fields
from .places import km_between

NEWEST = "https://www.ndbc.noaa.gov/data/latest_obs/latest_obs.txt"
NANOOS = "https://erddap.nanoos.org/erddap"
TIMEOUT_SECONDS = 6
# How long what a feed said is kept, and that it said nothing
KEEP_SECONDS = 600
RETRY_SECONDS = 60
SESSION = requests.Session()

# Older than this is not "now"
FRESH = timedelta(hours=3)
# These take a profile only a few times a day
FRESH_PROFILE = timedelta(hours=24)
# A buoy further than this from the model's water is in none of its cells,
# which are up to 3 km wide out at sea
MAX_KM = 3
# Where a profile is compared, m
PROFILE_DEPTHS = (3, 10, 30, 100)
# NDBC's buoys measure about a metre down
NEAR_SURFACE = 1
MMOL_PER_MG = 31.25

NANOOS_VARIABLES = {
    "temp": ("sea_water_temperature", 1),
    "salt": ("sea_water_practical_salinity", 1),
    "oxygen": ("mass_concentration_of_oxygen_in_sea_water", MMOL_PER_MG),
}


@dataclass(frozen=True)
class Buoy:
    name: str
    lat: float
    lon: float
    # Its number in NDBC's list
    station: str = ""
    # NANOOS's datasets of it: fixed sensors, or profiles
    sensors: tuple[str, ...] = ()
    profiles: str = ""


@dataclass
class Reading:
    at: datetime
    # The variable, by depth in metres: {"temp": {1: 9.8}}
    values: dict[str, dict[float, float]] = field(default_factory=dict)


BUOYS = [
    Buoy("Newport shelf buoy", 44.639, -124.304, "46097"),
    Buoy("Stonewall Bank buoy", 44.679, -124.535, "46050"),
    Buoy("Tillamook offshore buoy", 45.928, -125.815, "46089"),
    Buoy("Astoria Canyon buoy", 46.133, -124.640, "46248"),
    Buoy("Columbia River Bar buoy", 46.148, -124.508, "46029"),
    Buoy("Clatsop Spit buoy", 46.215, -124.129, "46243"),
    Buoy("Grays Harbor buoy", 46.857, -124.243, "46211"),
    Buoy("Westport shelf buoy", 46.988, -124.567, "46099"),
    Buoy("Cape Elizabeth buoy", 47.351, -124.741, "46041"),
    Buoy("Cha'ba buoy off La Push", 47.967, -124.950, sensors=("chaba_hydro",)),
    Buoy("Neah Bay buoy", 48.493, -124.727, "46087"),
    Buoy("Angeles Point buoy", 48.171, -123.600, "46267"),
    Buoy("New Dungeness buoy", 48.332, -123.179, "46088"),
    Buoy("La Perouse Bank buoy", 48.840, -126.000, "46206"),
    Buoy("Southern Georgia Strait buoy", 49.020, -123.430, "46303"),
    Buoy("English Bay buoy", 49.300, -123.360, "46304"),
    Buoy("Halibut Bank buoy", 49.340, -123.730, "46146"),
    Buoy("Sentry Shoal buoy", 49.910, -124.980, "46131"),
    Buoy("Bellingham Bay buoy", 48.724, -122.576,
         sensors=("bellinghambay_surfhydro", "bellinghambay_deephydro")),
    Buoy("Point Wells buoy", 47.761, -122.397, profiles="orca_hydro_pointwells"),
    Buoy("Carr Inlet buoy", 47.280, -122.730, profiles="orca_hydro_carrinlet"),
    Buoy("Hansville buoy", 47.908, -122.628, profiles="orca_hydro_hansville"),
    Buoy("Dabob Bay buoy", 47.803, -122.803, profiles="orca_hydro_dabobbay"),
    Buoy("Hoodsport buoy", 47.422, -123.113, profiles="orca_hydro_hoodsport"),
    Buoy("Twanoh buoy", 47.375, -123.008, profiles="orca_hydro_twanoh"),
]


@cache
def cell_of(buoy: Buoy) -> int | None:
    """Which of fields.grid()'s cells a buoy is in"""
    g = fields.grid()
    east = (g["lon"] - buoy.lon) * math.cos(math.radians(buoy.lat))
    cell = int(np.argmin((g["lat"] - buoy.lat) ** 2 + east ** 2))
    km = km_between(buoy.lat, buoy.lon, float(g["lat"][cell]), float(g["lon"][cell]))
    return cell if km <= MAX_KM else None


def buoys_in(inside) -> list[Buoy]:
    """The buoys in a water, whether or not they measure just now"""
    return [buoy for buoy in BUOYS
            if (cell := cell_of(buoy)) is not None and inside[cell]]


# ------------------------------------------------------------------ the feeds

_kept: dict[str, tuple[float, str]] = {}
_keeping = Lock()


def _text(url) -> str:
    """What a feed says, or nothing if it does not answer"""
    with _keeping:
        until, text = _kept.get(url, (0, ""))
    if time.monotonic() < until:
        return text
    try:
        response = SESSION.get(url, timeout=TIMEOUT_SECONDS)
        response.raise_for_status()
        text, seconds = response.text, KEEP_SECONDS
    except requests.RequestException:
        text, seconds = "", RETRY_SECONDS
    with _keeping:
        _kept[url] = time.monotonic() + seconds, text
    return text


def _number(text) -> float | None:
    try:
        value = float(text)
    except (TypeError, ValueError):
        return None
    return value if math.isfinite(value) else None


def _newest_of_station(station) -> Reading | None:
    lines = _text(NEWEST).splitlines()
    if not lines:
        return None
    names = lines[0].lstrip("#").split()
    for line in lines[1:]:
        row = dict(zip(names, line.split()))
        if row.get("STN") != station:
            continue
        # A value that is missing is "MM"
        if (warm := _number(row.get("WTMP"))) is None:
            return None
        at = datetime(*(int(row[part]) for part in ("YYYY", "MM", "DD", "hh", "mm")), tzinfo=UTC)
        return Reading(at, {"temp": {NEAR_SURFACE: warm}})
    return None


def _rows(url) -> list[dict]:
    """The rows of one of NANOOS's tables, whose second line has the units"""
    return list(csv.DictReader(_text(url).splitlines()))[1:]


def _good(row) -> dict[str, float]:
    """The values of a row that passed NANOOS's checks: 1 is a pass"""
    return {variable: value * scale for variable, (name, scale) in NANOOS_VARIABLES.items()
            if row.get(f"{name}_qc_aggregate") == "1"
            and (value := _number(row.get(name))) is not None}


def _columns() -> list[str]:
    return [column for name, _ in NANOOS_VARIABLES.values()
            for column in (name, f"{name}_qc_aggregate")]


def _newest_of_sensors(dataset) -> Reading | None:
    since = "now-3hours"
    newest = None
    for row in _rows(f"{NANOOS}/tabledap/{dataset}.csv?"
                     f"{','.join(['time', 'depth', *_columns()])}&time%3E={since}"):
        deep = _number(row["depth"])
        if deep is None or not (good := _good(row)):
            continue
        at = datetime.fromisoformat(row["time"])
        if newest is None or at > newest.at:
            newest = Reading(at)
        if at == newest.at:
            for variable, value in good.items():
                newest.values.setdefault(variable, {})[deep] = value
    return newest


def _newest_profile(dataset) -> Reading | None:
    """The last of its profiles that got to one of the depths compared: the
    buoy's winch does not always come all the way up"""
    # The last three, at every metre (they are kept by the quarter)
    part = "%5Blast-2:last%5D%5B0:4:last%5D"
    casts: dict[str, dict] = {}
    for row in _rows(f"{NANOOS}/griddap/{dataset}.csv?" + ",".join(
            column + part for column in _columns())):
        deep = _number(row["depth"])
        if deep not in PROFILE_DEPTHS:
            continue
        for variable, value in _good(row).items():
            casts.setdefault(row["cast_start_time"], {}).setdefault(variable, {})[deep] = value
    if not casts:
        return None
    newest = max(casts)
    return Reading(datetime.fromisoformat(newest), casts[newest])


def reading_of(buoy: Buoy) -> Reading | None:
    """What a buoy measured last, if that is recent"""
    if buoy.station:
        found = [_newest_of_station(buoy.station)]
    elif buoy.profiles:
        found = [_newest_profile(buoy.profiles)]
    else:
        found = [_newest_of_sensors(dataset) for dataset in buoy.sensors]
    limit = timezone.now() - (FRESH_PROFILE if buoy.profiles else FRESH)
    found = [one for one in found if one and one.at >= limit]
    if not found:
        return None
    # A buoy's sensors, each read in its own minutes
    together = Reading(max(one.at for one in found))
    for one in found:
        for variable, values in one.values.items():
            together.values.setdefault(variable, {}).update(values)
    return together


def readings(buoys) -> list[tuple[Buoy, Reading]]:
    """Those that measure just now, with the most measured first"""
    with ThreadPoolExecutor(6) as pool:
        found = list(zip(buoys, pool.map(reading_of, buoys)))
    return sorted(((buoy, one) for buoy, one in found if one),
                  key=lambda pair: (-len(pair[1].values), -pair[1].at.timestamp()))


# ------------------------------------------------------------------ the model

def forecast_at(manifest, variable, cell, moment, deepest) -> dict[float, float] | None:
    """The forecast in one cell at the step nearest a moment, by depth in
    metres, from the surface to past `deepest` or the sea floor; None when
    there is no such step"""
    floor = float(fields.depths()[cell])
    levels = {}
    for level in manifest["regions"]["full"]["series"][variable]:
        deep = {"surface": 0.0, "bottom": floor}.get(level)
        levels[level] = float(level) if deep is None else deep
    # Those needed: a map is read for each
    past = min((deep for deep in levels.values() if deep >= deepest), default=floor)
    levels = {level: deep for level, deep in levels.items() if deep <= min(past, floor)}

    def value(level):
        times = fields.forecast_steps(manifest, variable, level)
        step = min(range(len(times)), key=lambda i: abs(times[i] - moment))
        # Steps are up to four hours apart
        if abs(times[step] - moment) > timedelta(hours=2):
            return None
        return float(fields.forecast_field(manifest, variable, level, step)[cell])

    with ThreadPoolExecutor(6) as pool:
        values = list(pool.map(value, levels))
    if None in values:
        return None
    return dict(sorted((deep, value) for deep, value in zip(levels.values(), values)
                       if math.isfinite(value)))


def at_depth(by_depth, deep) -> float | None:
    """The forecast between two of its depths; None below the sea floor"""
    depths = list(by_depth)
    # The stored depth of the sea floor is good to about 3%
    if not depths or deep > depths[-1] * 1.05 + 1:
        return None
    return float(np.interp(deep, depths, list(by_depth.values())))
