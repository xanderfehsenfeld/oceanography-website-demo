"""What the assistant can look up. Each tool only reads, checks its own
arguments, and returns a small summary: the model never sees the database,
and never writes a query."""

import json
import math
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta
from functools import cache, lru_cache
from inspect import signature
from statistics import median
from zoneinfo import ZoneInfo

import numpy as np
import requests
from django.contrib.gis.db.models import LineStringField
from django.contrib.gis.db.models.functions import Distance
from django.contrib.gis.geos import Point
from django.contrib.gis.measure import D
from django.db.models import Count, Max
from django.db.models.functions import Cast
from django.utils import timezone

from world.models import DriftForecast

from . import digest, fields, ocean, samples, series
from .places import find, km_between
from .plumes import COMPASS, plumes_now, rivers_near
from .regions import DATA, UNNAMED, region_at, regions, water_name
from .waters import UnknownWater, find_water

AREAS = {
    "puget_sound": "PS_tracks.json",
    "willapa_grays_harbor": "wgh0_tracks.json",
}
MAX_FORECASTS = 31
MAX_ROWS = 100
PACIFIC = ZoneInfo("America/Los_Angeles")
# A water with fewer drifters says more about them than about the water
MIN_DRIFTERS = 5
# The wind of a mooring further off says little about a water
MAX_WIND_KM = 60

UNITS = {
    "temp": "°C",
    "salt": "psu",
    "oxygen": "mmol O2/m³",
    "phytoplankton": "mmol N/m³",
    "NO3": "mmol N/m³ (nitrate)",
}
FORECAST_UNITS = {
    "temp": "°C",
    "salt": "psu",
    "oxygen": "mmol O2/m³ (below about 60 is hypoxic)",
    "phytoplankton": "mmol N/m³",
    "NO3": "mmol N/m³ (nitrate)",
    "PH": "pH",
    "ARAG": "aragonite saturation (below 1, shells dissolve)",
    "zeta": "m from about mean sea level",
}
LEVELS = ["surface", "10", "30", "100", "bottom"]
# The large areas the pipeline averages every day
REGIONS = ["all", "offshore", "shelf", "columbia", "juandefuca", "pugetsound", "georgia"]
HYPOXIA_REGIONS = ["all", "shelf", "hoodcanal", "pugetsound", "georgia"]


class ToolError(Exception):
    """A request that cannot be answered, with a reason the model can act on"""


def _number(value, name, low, high):
    try:
        value = float(value)
    except (TypeError, ValueError):
        raise ToolError(f"{name} must be a number")
    if not low <= value <= high:
        raise ToolError(f"{name} must be from {low} to {high}")
    return value


def _one_of(value, name, options):
    if value not in options:
        raise ToolError(f"{name} must be one of {', '.join(options)}")
    return value


def _day(value, name):
    try:
        return date.fromisoformat(value)
    except (TypeError, ValueError):
        raise ToolError(f"{name} must be a date, YYYY-MM-DD")


def _pacific(moment):
    return f"{moment.astimezone(PACIFIC):%a %Y-%m-%d %H:%M} Pacific"


def _speed(km_per_hour):
    return {"mph": round(km_per_hour / 1.609344, 2), "knots": round(km_per_hour / 1.852, 2),
            "cm_per_s": round(km_per_hour / 0.036)}


# ------------------------------------------------------------------ drifters

def _water(name):
    """The name as the map has it, and whether a region (or None) is in that
    water: a named one, one of Puget Sound's basins, or a group of them"""
    try:
        return find_water(name)
    except UnknownWater as error:
        raise ToolError(str(error))


def _cells(water):
    """The water's name, its regions' numbers, and its cells in the model"""
    name, is_in = _water(water)
    values = frozenset(i for i, region in enumerate(regions(), 1) if is_in(region))
    inside = fields.cells_in(values)
    if not inside.any():
        raise ToolError(f"{name} is too small for the model's grid: ask about the water around it")
    return name, values, inside


@lru_cache(maxsize=3)
def _read_paths(forecast_id, newest_track):
    """Every drifter's positions and the region each is in. `newest_track`
    is only there to read them again when a forecast is archived again."""
    paths = [path.coords for path in DriftForecast.objects.get(id=forecast_id)
             .tracks.order_by("id").values_list("path", flat=True)]
    return [(path, [region_at(lat, lon) for lon, lat in path]) for path in paths]


def _paths(forecast):
    return _read_paths(forecast.id, forecast.tracks.aggregate(newest=Max("id"))["newest"])


def _steps(forecast, path):
    """km/h over each step of a path"""
    return [km_between(a[1], a[0], b[1], b[0]) / ((then - now).total_seconds() / 3600)
            for a, b, now, then in zip(path, path[1:], forecast.times, forecast.times[1:])]


def _forecasts(area, first_date, last_date):
    """The archived forecasts asked for, newest first: the latest one, unless
    there are dates."""
    kept = DriftForecast.objects.filter(
        tracks_filename=AREAS[_one_of(area, "area", AREAS)])
    if not first_date and not last_date:
        chosen = list(kept[:1])
    else:
        first = _day(first_date or last_date, "first_date")
        last = _day(last_date or first_date, "last_date")
        chosen = list(kept.filter(start__date__gte=first,
                                  start__date__lte=last)[:MAX_FORECASTS + 1])
        if len(chosen) > MAX_FORECASTS:
            raise ToolError(f"at most {MAX_FORECASTS} forecasts at a time: narrow the dates")
    if not chosen:
        raise ToolError("no archived forecast for those dates: see list_data")
    return chosen


def _circle(lat, lon, radius_km):
    return (Point(_number(lon, "lon", -180, 180), _number(lat, "lat", -90, 90), srid=4326),
            _number(radius_km, "radius_km", 0.1, 50))


def _where(points):
    """Where a group of drifters is, in words and as a middle point"""
    waters = Counter(water_name(lat, lon) for lon, lat in points)
    return {
        "waters": dict(waters.most_common(6)),
        "middle": {"lat": round(median(p[1] for p in points), 3),
                   "lon": round(median(p[0] for p in points), 3)},
    }


def _later(forecast, paths):
    """Where a group of drifters is one, two and three days after its release"""
    result = {}
    for hours in (24, 48, 72):
        moment = forecast.start + timedelta(hours=hours)
        if moment not in forecast.times:
            continue
        at = forecast.times.index(moment)
        now = [path[at] for path in paths]
        result[f"after_{hours}_hours"] = {
            **_where(now),
            "median_km_from_release": round(median(
                km_between(p[0][1], p[0][0], q[1], q[0])
                for p, q in zip(paths, now)), 1),
        }
    return result


def drifters_released_near(lat, lon, radius_km=3, area="puget_sound",
                           first_date=None, last_date=None):
    point, radius = _circle(lat, lon, radius_km)
    results = []
    for forecast in _forecasts(area, first_date, last_date):
        tracks = list(forecast.tracks.filter(release__dwithin=(point, D(km=radius))))
        row = {"released": forecast.start.isoformat(), "drifters": len(tracks)}
        if tracks:
            row |= _later(forecast, [track.path.coords for track in tracks])
        else:
            closest = (forecast.tracks.annotate(d=Distance("release", point))
                       .order_by("d").first())
            row["nearest_release_km"] = round(closest.d.km, 1)
        results.append(row)
    return {"forecasts": results}


def drifters_released_in(water, area="puget_sound", first_date=None, last_date=None):
    name, is_in = _water(water)
    results = []
    for forecast in _forecasts(area, first_date, last_date):
        paths = [path for path, where in _paths(forecast) if is_in(where[0])]
        results.append({"released": forecast.start.isoformat(), "drifters": len(paths),
                        **(_later(forecast, paths) if paths else {})})
    return {"water": name, "forecasts": results}


def drifters_arriving_in(water, area="puget_sound", first_date=None, last_date=None):
    name, is_in = _water(water)
    results = []
    for forecast in _forecasts(area, first_date, last_date):
        came = []
        for path, where in _paths(forecast):
            first = next((i for i, region in enumerate(where) if is_in(region)), 0)
            if first:
                hours = (forecast.times[first] - forecast.start).total_seconds() / 3600
                came.append((path[0], hours))
        row = {"released": forecast.start.isoformat(),
               "drifters_released_outside_that_come_in": len(came)}
        if came:
            hours = [h for _, h in came]
            row["released_from"] = _where([start for start, _ in came])["waters"]
            row["hours_until_arrival"] = {
                "first": min(hours), "median": median(hours), "last": max(hours)}
        results.append(row)
    return {"water": name, "forecasts": results}


def drift_from_now(water, hours=12, area="puget_sound"):
    name, is_in = _water(water)
    hours = _number(hours, "hours", 1, 72)
    [forecast] = _forecasts(area, None, None)
    now = timezone.now()
    first = max((i for i, t in enumerate(forecast.times) if t <= now), default=0)
    last = max(i for i, t in enumerate(forecast.times)
               if t <= forecast.times[first] + timedelta(hours=hours))
    if last == first:
        raise ToolError(f"the latest forecast ended {_pacific(forecast.times[-1])}")
    paths = [path[first:last + 1] for path, where in _paths(forecast) if is_in(where[first])]
    if not paths:
        raise ToolError(f"no drifter is in {name} now: ask about the water around it")
    lasting = (forecast.times[last] - forecast.times[first]).total_seconds() / 3600
    travelled = [sum(km_between(a[1], a[0], b[1], b[0]) for a, b in zip(path, path[1:]))
                 for path in paths]
    ends = [path[-1] for path in paths]
    return {
        "water": name, "from": _pacific(forecast.times[first]),
        "to": _pacific(forecast.times[last]), "drifters": len(paths),
        "percent_still_in_it": round(100 * sum(
            is_in(region_at(lat, lon)) for lon, lat in ends) / len(ends)),
        "ends_in": _where(ends)["waters"],
        "median_km_travelled": round(median(travelled), 1),
        "median_km_from_where_it_was": round(median(
            km_between(p[0][1], p[0][0], p[-1][1], p[-1][0]) for p in paths), 1),
        "typical_speed": _speed(median(travelled) / lasting),
    }


# What to show on the map for a tool's result, as in a mark (scenes.py)
MARK = "show_on_the_map"
SPEED_HOURS = 3


def water_speed(water, area="puget_sound"):
    name, is_in = _water(water)
    [forecast] = _forecasts(area, None, None)
    steps = [(speed, moment, path[i], where[i])
             for path, where in _paths(forecast)
             for i, (speed, moment) in enumerate(zip(_steps(forecast, path), forecast.times))
             if is_in(where[i])]
    if not steps:
        raise ToolError(f"no drifter of the latest forecast is ever in {name}")

    def fastest(steps):
        if not steps:
            return None
        speed, moment, (lon, lat), region = max(steps, key=lambda step: step[0])
        return {**_speed(speed), "in_the_hour_from": _pacific(moment), "in": region["name"],
                "lat": round(lat, 3), "lon": round(lon, 3)}

    now = timezone.now()
    # Drifters in the water some hours before it is fastest, until after it
    peak = max([step for step in steps if step[1] >= now] or steps, key=lambda step: step[0])[1]
    begin, end = (peak + timedelta(hours=h) for h in (-SPEED_HOURS, SPEED_HOURS))
    return {
        "water": name,
        MARK: f"drifters; {name}; {begin.isoformat()} to {end.isoformat()}",
        "forecast_from": _pacific(forecast.start), "forecast_to": _pacific(forecast.times[-1]),
        "fastest_still_to_come": fastest([step for step in steps if step[1] >= now]),
        "fastest_of_whole_forecast": fastest(steps),
        "typical": _speed(median(step[0] for step in steps)),
        "note": "Surface speeds of simulated drifters, each averaged over an hour: where no "
                "drifter goes is not counted, and brief peaks can be faster.",
    }


COMPARISONS = {
    "track_length": "median_km_travelled",
    "distance_from_start": "median_km_from_start",
    "staying": "percent_ending_where_released",
}


MAX_FOUND = 3


def _length(path):
    return sum(km_between(a[1], a[0], b[1], b[0]) for a, b in zip(path, path[1:]))


def _straight(path):
    return km_between(path[0][1], path[0][0], path[-1][1], path[-1][0])


def find_drifters(released_in=None, passes_through=None, ends_in=None, order="longest",
                  first_date=None, last_date=None):
    """Single drifters, by both measures of how far they go"""
    longest = _one_of(order, "order", ["longest", "shortest"]) == "longest"
    asked = {key: _water(water) for key, water in (
        ("released_in", released_in), ("passes_through", passes_through),
        ("ends_in", ends_in)) if water}
    found = []
    for area in AREAS:
        try:
            forecasts = _forecasts(area, first_date, last_date)
        except ToolError:
            continue  # the other area may have some
        for forecast in forecasts:
            for number, (path, where) in enumerate(_paths(forecast)):
                parts = {"released_in": where[:1], "passes_through": where,
                         "ends_in": where[-1:]}
                if all(any(map(is_in, parts[key])) for key, (_, is_in) in asked.items()):
                    found.append((_length(path), _straight(path), forecast, number, path, where))
    if not found:
        raise ToolError("no drifter does that: ask for less, or about a larger water")

    def described(row):
        length, straight, forecast, number, path, where = row
        waters = list(dict.fromkeys(r["name"] if r else UNNAMED for r in where))
        return {
            "id": f"{forecast.id}-{number}",
            "km_along_its_path": round(length, 1), "km_as_the_crow_flies": round(straight, 1),
            "starts_in": waters[0], "starts_at": _pacific(forecast.times[0]),
            "ends_in": where[-1]["name"] if where[-1] else UNNAMED,
            "ends_at": _pacific(forecast.times[-1]),
            "waters_on_the_way": waters[:8],
        }

    def first_by(measure):
        return [described(row) for row in
                sorted(found, key=lambda row: row[measure], reverse=longest)[:MAX_FOUND]]

    return {**{key: name for key, (name, _) in asked.items()},
            "drifters_that_match": len(found),
            f"{order}_along_the_path": first_by(0),
            f"{order}_as_the_crow_flies": first_by(1),
            "note": "The path counts every turn with the tide; as the crow flies is from the "
                    "start straight to the end. To show one on the map mark: drifter; its id"}


def drifter_paths(ids) -> dict:
    """The paths of drifters by the ids that find_drifters gives them"""
    rows = []
    for text in ids:
        forecast_id, _, number = text.partition("-")
        try:
            forecast = DriftForecast.objects.get(id=int(forecast_id))
            path, where = _paths(forecast)[int(number)]
        except (ValueError, IndexError, DriftForecast.DoesNotExist):
            raise ToolError(f"there is no drifter {text}")
        rows.append((forecast, path, where[0]))
    forecast = rows[0][0]
    if any(other.id != forecast.id for other, _, _ in rows):
        raise ToolError("drifters of different forecasts")
    return {"times": forecast.times, "paths": [path for _, path, _ in rows],
            "starts": [region for _, _, region in rows],
            "km": [[round(_length(path), 1), round(_straight(path), 1)] for _, path, _ in rows]}


def compare_waters(by, area="puget_sound"):
    key = COMPARISONS[_one_of(by, "by", COMPARISONS)]
    [forecast] = _forecasts(area, None, None)
    hours = (forecast.times[-1] - forecast.start).total_seconds() / 3600
    groups = {}
    for path, where in _paths(forecast):
        start, end = ((r["name"] if r else UNNAMED) for r in (where[0], where[-1]))
        groups.setdefault(start, []).append((_length(path), _straight(path), end == start))
    rows = [{
        "released_in": name, "drifters": len(group),
        "median_km_travelled": round(median(g[0] for g in group), 1),
        "median_km_from_start": round(median(g[1] for g in group), 1),
        "percent_ending_where_released": round(100 * sum(g[2] for g in group) / len(group)),
    } for name, group in groups.items() if len(group) >= MIN_DRIFTERS and name != UNNAMED]
    rows.sort(key=lambda row: -row[key])
    return {"released": _pacific(forecast.start), "hours": hours,
            "sorted_by": key, "most": rows[:8], "least": rows[8:][-5:],
            "note": f"Only waters where at least {MIN_DRIFTERS} drifters are released."}


def drifters_arriving_near(lat, lon, radius_km=3, area="puget_sound",
                           first_date=None, last_date=None):
    point, radius = _circle(lat, lon, radius_km)
    results = []
    for forecast in _forecasts(area, first_date, last_date):
        passing = list(
            forecast.tracks
            .annotate(line=Cast("path", LineStringField(srid=4326, geography=True)))
            .filter(line__dwithin=(point, D(km=radius)))
            .exclude(release__dwithin=(point, D(km=radius))))
        row = {"released": forecast.start.isoformat(),
               "drifters_released_elsewhere_that_come_within_radius": len(passing)}
        if passing:
            hours = []
            for track in passing:
                distances = [km_between(point.y, point.x, y, x) for x, y in track.path.coords]
                first = next((i for i, km in enumerate(distances) if km <= radius),
                             distances.index(min(distances)))
                hours.append((forecast.times[first] - forecast.start).total_seconds() / 3600)
            row["released_from"] = _where([t.path.coords[0] for t in passing])
            row["hours_until_arrival"] = {
                "first": min(hours), "median": median(hours), "last": max(hours)}
        results.append(row)
    return {"forecasts": results}


# --------------------------------------------------------- the ocean forecast

def _spot(field, inside, pick):
    """The highest or lowest value of a water, and where it is"""
    g = fields.grid()
    at = np.flatnonzero(inside & np.isfinite(field))
    cell = at[pick(field[at])]
    lat, lon = float(g["lat"][cell]), float(g["lon"][cell])
    return {"value": round(float(field[cell]), 2), "in": water_name(lat, lon),
            "lat": round(lat, 3), "lon": round(lon, 3)}


def _forecast_choice(variable, level):
    _one_of(variable, "variable", FORECAST_UNITS)
    level = _one_of(str(level), "level", LEVELS) if variable != "zeta" else "surface"
    manifest = fields.latest()
    return level, manifest, fields.forecast_steps(manifest, variable, level)


def forecast_conditions(water, variable, level="surface"):
    level, manifest, times = _forecast_choice(variable, level)
    name, _, inside = _cells(water)
    now = fields.step_now(times)
    # Now, and a few moments of what is left
    left = len(times) - 1 - now
    steps = sorted({now + round(left * i / 4) for i in range(5)})
    maps = fields.forecast_fields(manifest, variable, level, steps)
    if fields.mean(maps[0], inside) is None:
        raise ToolError(f"{name} is not as deep as {level} m")
    return {
        "water": name, "level": level if level in ("surface", "bottom") else f"{level} m deep",
        "units": FORECAST_UNITS[variable],
        "average": {_pacific(times[step]): round(fields.mean(field, inside), 2)
                    for step, field in zip(steps, maps)},
        "highest_now": _spot(maps[0], inside, np.argmax),
        "lowest_now": _spot(maps[0], inside, np.argmin),
    }


def rank_waters_now(variable, level="surface", within="everywhere"):
    level, manifest, times = _forecast_choice(variable, level)
    name, values, _ = _cells(within)
    step = fields.step_now(times)
    means = fields.means_by_water(fields.forecast_field(manifest, variable, level, step))
    # A water of a few cells says more about the shore than about the water
    counts = np.bincount(fields.grid()["water"], minlength=means.size)
    rows = sorted(((round(float(means[i]), 2), regions()[i - 1]["name"]) for i in values
                   if np.isfinite(means[i]) and counts[i] >= 20), reverse=True)
    if not rows:
        raise ToolError(f"nothing in {name} at that level")
    row = "{1}: {0}".format
    return {"at": _pacific(times[step]), "within": name, "level": level,
            "units": FORECAST_UNITS[variable], "waters_compared": len(rows),
            "highest": [row(*r) for r in rows[:8]],
            "lowest": [row(*r) for r in reversed(rows[8:][-8:])],
            "note": "Averages over each water; only those with at least 20 of the model's cells."}


def river_plumes(water=None):
    when, plumes = plumes_now()
    result = {"at": _pacific(when)}
    if water:
        name, values, inside = _cells(water)
        g = fields.grid()
        area = float(g["area"][inside].sum())
        manifest = fields.latest()
        times = fields.forecast_steps(manifest, "salt", "surface")
        salt = fields.forecast_field(manifest, "salt", "surface", fields.step_now(times))
        # Rivers make no salt: where it is saltier, deeper or ocean water is up
        typical = float(np.nanmedian(salt[inside]))
        result |= {"water": name, "typical_salinity": round(typical, 1),
                   "percent_of_it_1_psu_saltier_than_typical": round(
                       100 * float(g["area"][inside & (salt > typical + 1)].sum()) / area, 1),
                   "freshest": _spot(salt, inside, np.argmin),
                   "saltiest": _spot(salt, inside, np.argmax)}
    rows = []
    for plume in plumes:
        cells = plume["cells"]
        waters = Counter()
        for number, km2 in zip(fields.grid()["water"][cells], fields.grid()["area"][cells]):
            waters[regions()[number - 1]["name"]] += float(km2)
        row = {
            "river": plume["river"], "area_km2": round(plume["area_km2"]),
            "reaches_km_from_mouth": round(plume["reaches_km"]),
            "lies_to_the": plume["lies_to_the"] + " of the mouth",
            "average_salinity": round(plume["salinity"], 1),
            "salinity_of_surroundings": round(plume["surroundings"], 1),
            "mostly_in": [name for name, _ in waters.most_common(4)],
        }
        if plume["joins"]:
            row["joins_the_plume_of"] = plume["joins"]
        if water:
            covered = float(fields.grid()["area"][cells[inside[cells]]].sum())
            if not covered:
                continue
            row["percent_of_the_water_covered"] = round(100 * covered / area, 1)
        rows.append(row)
    return result | {"plumes": rows, "note":
                     "A plume is surface water at least 2 psu fresher than the water around, "
                     "joined to a river's mouth. It is put down to the nearest river by water: "
                     "an estimate, as the model does not mark each river's water. Where plumes "
                     "join, the rivers are mixed. Salty patches are never from a river: they are "
                     "ocean or deeper water, mixed up or flowing in. For small creeks there is "
                     "no data."}


# -------------------------------------------------------------- the hindcast

def ocean_history(variable, water, group_by, start_date="2013-01-01",
                  end_date="2024-12-31"):
    _one_of(variable, "variable", UNITS)
    _one_of(group_by, "group_by", ["day", "month", "year", "calendar_month"])
    start, end = _day(start_date, "start_date"), _day(end_date, "end_date")
    name, first, values, part = _daily(variable, water)
    rows = ocean.grouped(first, values, start, end, group_by)
    if not rows:
        raise ToolError("no data for those dates: the record is 2013-01-01 to 2024-12-31")
    if len(rows) > MAX_ROWS:
        raise ToolError(f"that is {len(rows)} rows, at most {MAX_ROWS}: "
                        "group by a longer period or narrow the dates")
    return {"water": name, "units": UNITS[variable], "surface_averages": rows,
            **({"note": part} if part else {})}


LESS_AND_MORE = {
    "temp": ("colder", "warmer"), "salt": ("fresher", "saltier"),
    "oxygen": ("lower", "higher"), "phytoplankton": ("lower", "higher"), "NO3": ("lower", "higher"),
}


def _rank_in_words(variable, percentile):
    """"fresher than 88% of days": a bare 12th percentile gets read backwards"""
    if percentile is None:
        return None
    less, more = LESS_AND_MORE[variable]
    word, percent = (less, 100 - percentile) if percentile < 50 else (more, percentile)
    how = "unusual" if percent > 90 else f"a little {word} than usual" if percent > 75 else "about usual"
    return f"{how}: {word} than {percent}% of days in this season of 2013-2024"


# Days either side of the date that count as the same season, as in the digest
SEASON_DAYS = 15
MMOL_PER_MG = 31.25


def how_usual(water, variable, below=None, above=None):
    """The same season in every year of the hindcast, and where the forecast
    is among them"""
    _one_of(variable, "variable", [*UNITS, "bottom_oxygen"])
    name, chosen, _ = _cells(water)
    now = timezone.now().astimezone(PACIFIC).date()
    if variable == "bottom_oxygen":
        # Only monthly maps of it are kept
        units, season = "mg/L (below 2 is hypoxic)", f"the month of {now:%B}, 2014-2024"
        maps = fields.map_means("hypoxia", chosen)[:, 0]
        found = [(y, float(v)) for y, m, v in
                 _months({"start": {"year": 2014, "month": 1}}, maps)
                 if m == now.month and np.isfinite(v)]
    else:
        units, season = UNITS[variable], f"within {SEASON_DAYS} days of {now:%B} {now.day}, 2013-2024"
        first, values = fields.daily(variable, chosen)
        found = []
        for i in np.flatnonzero(np.isfinite(values)).tolist():
            day = first + timedelta(days=i)
            # Days into the year, going round at its end
            apart = abs(day.timetuple().tm_yday - now.timetuple().tm_yday)
            if min(apart, 365 - apart) <= SEASON_DAYS:
                found.append((day.year, float(values[i])))
    if not found:
        raise ToolError(f"the hindcast has no {variable} in {name}")
    values = np.array([v for _, v in found])
    years: dict[int, list] = {}
    for year, value in found:
        years.setdefault(year, []).append(value)
    low, middle, high = np.percentile(values, [10, 50, 90])
    result = {
        "water": name, "units": units, "season": season,
        "record": "monthly means" if variable == "bottom_oxygen" else "daily surface means",
        "median": round(float(middle), 2),
        "middle_80_percent": [round(float(low), 2), round(float(high), 2)],
        "lowest_and_highest": [round(float(values.min()), 2), round(float(values.max()), 2)],
        "mean_by_year": {y: round(sum(v) / len(v), 2) for y, v in years.items()},
    }
    for word, limit, hit in (("below", below, np.less), ("above", above, np.greater)):
        if limit is None:
            continue
        limit = _number(limit, word, -1000, 1000)
        result[f"percent_of_the_record_{word}_{limit:g}"] = round(
            100 * float(hit(values, limit).mean()))
        result[f"years_with_any_{word}_{limit:g}"] = [
            y for y, v in years.items() if hit(np.array(v), limit).any()]

    report = digest.of_water(fields.latest(), name) or {}
    key, level = ("oxygen", "bottom") if variable == "bottom_oxygen" else (variable, "surface")
    forecast = report.get("days", {}).get(key, {}).get(level)
    if forecast:
        scale = MMOL_PER_MG if variable == "bottom_oxygen" else 1
        result["forecast_each_day"] = [
            None if v is None else round(v / scale, 2) for v in forecast]
    ranked = report.get("usual", {}).get(variable)
    result["forecast_each_day_against_the_record"] = [
        _rank_in_words(variable, p) for p in ranked["percentile"]] if ranked else (
        "not known: the forecast's model differs from the record's in this, or it was not "
        "worked out. Tell what the record says, not whether the forecast is unusual")
    return result


# ------------------------------------------------- the hindcast, over the years

RECORD_NOTE = "This is the model's record of 2013-2024, not measurements."
MAX_EVENTS = 10


def _daily(variable, water):
    """A water's name, its daily surface means and their first day, and, when
    they are of a part of it only, a note that says so"""
    name, note = water, None
    if water not in REGIONS:
        name, chosen, _ = _cells(water)
        if name != "Everywhere":
            first, values = fields.daily(variable, chosen)
            share = fields.daily_share(chosen)
            if share < 0.9:
                note = f"Of {name}, this is the {round(100 * share)}% with the most of it."
            return name, first, np.asarray(values), note
        # Too large to be read in pieces, but it has an average of its own
        water = "all"
    first, series_of = ocean.daily_series(variable)
    return name, first, np.asarray(series_of[water]), note


def _is_in_puget_sound(water):
    _, is_in = _water(water)
    return all("basin" in region for region in regions() if is_in(region))


def _notes(*notes):
    return " ".join(filter(None, notes))


# Measured, from contents/docs/background/long_term_trends
OVER_A_CENTURY = {
    "temp": "Measurements show that Puget Sound's water has warmed by 0.5 to 1.0 °C over the last "
            "century, most at the surface of Hood Canal",
    "salt": "Measurements show little change in Puget Sound's salinity over the last century, but "
            "the surface of Hood Canal appears to be fresher by about 1 psu",
}


def long_term_trend(water, variable, calendar_month=None):
    _one_of(variable, "variable", [*UNITS, "bottom_oxygen"])
    if calendar_month is not None:
        calendar_month = int(_number(calendar_month, "calendar_month", 1, 12))
    if variable == "bottom_oxygen":
        name, chosen, _ = _cells(water)
        units, part = "mg/L", None
        months = _months({"start": {"year": 2014, "month": 1}},
                         fields.map_means("hypoxia", chosen)[:, 0].tolist())
    else:
        name, first, values, part = _daily(variable, water)
        units = UNITS[variable]
        months = series.monthly(first, values)
    found = series.trend(months, calendar_month)
    if not found:
        raise ToolError(f"the hindcast has too little {variable} in {name} for a trend")
    less, more = LESS_AND_MORE["oxygen" if variable == "bottom_oxygen" else variable]
    word = more if found.slope > 0 else less
    # Early and late values make plain how large the change is
    chosen_months = [(y, v) for y, m, v in months
                     if y in found.years and calendar_month in (None, m) and math.isfinite(v)]

    def mean_of(years):
        return round(float(np.mean([v for y, v in chosen_months if y in years])), 2)

    return {
        "water": name, "units": units, "years": f"{found.years[0]}-{found.years[-1]}",
        "months": "all" if calendar_month is None else f"{date(2000, calendar_month, 1):%B} only",
        "verdict": f"a clear trend: it gets {word}" if found.is_clear else
                   "no clear trend: the change could be chance",
        # In one piece, so that the change is not told without its range
        "change_per_decade": f"{10 * found.slope:+.2f}, 95% range {10 * found.low:+.2f} to "
                             f"{10 * found.high:+.2f}",
        "mean_of_first_4_years": mean_of(found.years[:4]),
        "mean_of_last_4_years": mean_of(found.years[-4:]),
        **({"measured_over_a_century": OVER_A_CENTURY[variable] + " (this site's page on "
            "observed long-term trends)."}
           if variable in OVER_A_CENTURY and _is_in_puget_sound(water) else {}),
        "note": _notes(
            f"This is the model's record of {found.years[0]}-{found.years[-1]}, not "
            "measurements.", "It is too short to tell climate change from natural swings of several "
            "years, such as the heatwave of 2014-2016.", part),
    }


def find_events(water, variable, kind="high", limit=None, year=None):
    _one_of(variable, "variable", UNITS)
    _one_of(kind, "kind", ["high", "low"])
    if limit is not None:
        limit = _number(limit, "limit", -1000, 1000)
    if year is not None:
        year = int(_number(year, "year", 2013, 2024))
    name, first, values, part = _daily(variable, water)
    if not np.isfinite(values).any():
        raise ToolError(f"the hindcast has no {variable} in {name}")
    found = series.events(first, values, kind == "high", limit)
    days: dict[int, int] = {}
    for event in found:
        for i in range(event.days):
            y = (event.start + timedelta(days=i)).year
            days[y] = days.get(y, 0) + 1
    last = first + timedelta(days=len(values) - 1)
    chosen = [e for e in found if year is None or e.start.year <= year <= e.end.year]
    longest = sorted(chosen, key=lambda e: -e.days)[:MAX_EVENTS]
    less, more = LESS_AND_MORE[variable]
    beyond = (f"{'above' if kind == 'high' else 'below'} {limit:g}" if limit is not None else
              f"{more if kind == 'high' else less} than 9 in 10 days around the same date")
    return {
        "water": name, "units": UNITS[variable],
        "an_event_is": f"5 days in a row or more, {beyond}",
        "events_found": len(chosen), **({"year": year} if year else {}),
        "longest_first": [{
            "from": e.start.isoformat(), "to": e.end.isoformat(), "days": e.days,
            "peak": round(e.peak, 2), "peak_on": e.peak_day.isoformat(),
            "peak_from_usual_for_the_date": round(e.peak_difference, 2),
            "mean_from_usual": round(e.mean_difference, 2),
        } for e in longest],
        # Ranked: from a list by year, it misjudges the years after the first few
        "event_days_a_year_most_first": [
            f"{y}: {n} days" for y, n in sorted(days.items(), key=lambda row: -row[1])],
        "years_without_events": [y for y in range(first.year, last.year + 1) if y not in days],
        "note": _notes(
            RECORD_NOTE,
            "For temperature, high events are marine heatwaves by the usual definition, but "
            "for the record behind it: 12 years, not 30." if variable == "temp" and
            kind == "high" and limit is None else None, part),
    }


def what_goes_together(water, variable, other_variable, other_water=None, max_lag_days=30):
    _one_of(variable, "variable", UNITS)
    _one_of(other_variable, "other_variable", UNITS)
    longest = int(_number(max_lag_days, "max_lag_days", 0, 90))
    name, first, values, part = _daily(variable, water)
    other_name, _, others, other_part = (
        _daily(other_variable, other_water) if other_water else
        _daily(other_variable, water))
    if (name, variable) == (other_name, other_variable):
        raise ToolError("that is the same thing twice: give another variable or other_water")
    for series_name, given in ((name, values), (other_name, others)):
        if not np.isfinite(given).any():
            raise ToolError(f"the hindcast has no such data in {series_name}")
    found = series.link(first, values, others, longest)
    one, other = f"{variable} in {name}", f"{other_variable} in {other_name}"

    def timing(lag):
        return "on the same day" if not lag else (
            f"{one} changes {lag} day{'s' * (lag > 1)} before {other}" if lag > 0 else
            f"{other} changes {-lag} day{'s' * (lag < -1)} before {one}")

    strength = "weak" if abs(found.r) < 0.3 else "moderate" if abs(found.r) < 0.6 else "strong"
    result = {
        "compared": [one, other],
        "verdict": f"a {strength} link: when {one} is higher than usual, {other} tends to be "
                   f"{'higher' if found.r > 0 else 'lower'}" if found.stands_out else
                   "no link that stands out from chance",
        "correlation": round(found.r, 2),
        "correlation_that_chance_gives": round(max(found.by_chance), 2),
    }
    if found.stands_out:
        result["best_timing"] = timing(found.lag)
        result["timings_about_as_good"] = [timing(lag) for lag in found.lags]
        if longest and longest in map(abs, found.lags):
            result["timing_is_uncertain"] = "it is at the end of the lags that were tried"
    result["correlation_on_the_same_day"] = round(found.r_same_day, 2)
    result["note"] = _notes(
        RECORD_NOTE, "Compared are differences from what is usual for the date, so that the "
        "seasons, which nearly everything follows, do not count. Going together does not show "
        "that one causes the other.", part, other_part and other_part != part and other_part)
    return result


def _months(manifest, values):
    year, month = manifest["start"]["year"], manifest["start"]["month"] - 1
    return [(year + (month + i) // 12, (month + i) % 12 + 1, v)
            for i, v in enumerate(values)]


def _feet(metres):
    """In words, with no more digits than are known"""
    def rough(value):
        return f"{float(f'{value:.2g}'):,.0f}"
    return f"about {rough(metres)} m ({rough(metres / 0.3048)} ft)"


def _depth_of(inside):
    lat, lon, metres = fields.deepest(inside)
    depth = fields.depths()
    here = inside & np.isfinite(depth)
    area = fields.grid()["area"][here]
    return {"deepest": _feet(metres),
            "deepest_point": {"in": water_name(lat, lon), "lat": lat, "lon": lon},
            "mean_depth": _feet(float(np.average(depth[here], weights=area))),
            "percent_shallower_than_20_m": round(100 * float(
                area[depth[here] < 20].sum() / area.sum()))}


def sea_floor(water="everywhere"):
    name, values, inside = _cells(water)
    result = {"water": name, **_depth_of(inside)}
    if len(values) > 1:
        g, depth = fields.grid(), np.nan_to_num(fields.depths())
        most = np.zeros(len(regions()) + 1)
        np.maximum.at(most, g["water"][inside], depth[inside])
        result["deepest_waters"] = [
            f"{regions()[i - 1]['name']}: {_feet(most[i])}" for i in np.argsort(-most)[:8] if most[i]]
    return {**result, "mark": f"(show: depth; {name})",
            "note": "The model's sea floor, in cells of 500 m or more: narrow holes are deeper in "
                    "reality. What the model covers ends off the shelf."}


def low_oxygen_area(region, threshold_mg_l=2, year=None):
    _one_of(region, "region", HYPOXIA_REGIONS)
    threshold = str(int(_number(threshold_mg_l, "threshold_mg_l", 2, 5)))
    _one_of(threshold, "threshold_mg_l", ["2", "3", "5"])
    data = ocean.read_json("hypoxia/areas.json")["regions"][region]
    months = _months(ocean.read_json("hypoxia/manifest.json"), data["below"][threshold])
    result = {"region_km2": round(data["totalKm2"]),
              "meaning": f"km² of sea floor with monthly mean oxygen below {threshold} mg/L"}
    if year:
        year = int(_number(year, "year", 2014, 2024))
        result["months"] = {f"{y}-{m:02}": round(v) for y, m, v in months if y == year}
    else:
        by_year: dict[int, list] = {}
        for y, m, v in months:
            by_year.setdefault(y, []).append((v, m))
        result["years"] = {
            y: {"mean_km2": round(sum(v for v, _ in vs) / len(vs)),
                "largest_km2": round(max(vs)[0]), "largest_in_month": max(vs)[1]}
            for y, vs in by_year.items()}
    return result


MONTHLY = {
    "temperature_anomaly": ("sst-anomaly", "°C above or below normal for the month, surface"),
    "bottom_oxygen": ("hypoxia", "mg/L at the sea floor (below 2 is hypoxic)"),
    "surface_current": ("currents", "cm/s, the monthly mean flow, which the tides are not in"),
}


def monthly_history(what, water, year=None):
    dataset, units = MONTHLY[_one_of(what, "what", MONTHLY)]
    name, values, _ = _cells(water)
    start = 2014
    if year:
        start = int(_number(year, "year", 2014, 2024))
    maps = fields.map_means(dataset, values, start - 2014 if year else None)
    digits = 2
    series = maps[:, 0]
    if what == "surface_current":
        series, digits = series * 100, 1
    if not np.isfinite(series).any():
        raise ToolError(f"no data in {name}")
    months = [(y, m, round(float(v), digits))
              for y, m, v in _months({"start": {"year": start, "month": 1}}, series)]
    result = {"water": name, "units": units}
    if what == "surface_current":
        # The other two parts are the flow's: eastward and northward
        east, north = np.nanmean(maps[:, 1]), np.nanmean(maps[:, 2])
        result["mean_flow_towards_degrees"] = round(math.degrees(math.atan2(east, north)) % 360)
    if year:
        return result | {"months": {f"{y}-{m:02}": v for y, m, v in months}}

    def averages(key):
        groups: dict[int, list] = {}
        for y, m, v in months:
            groups.setdefault(y if key == "year" else m, []).append(v)
        return {k: round(sum(v) / len(v), digits) for k, v in groups.items()}

    ranked = sorted(months, key=lambda r: r[2])
    return result | {
        "by_year": averages("year"), "by_calendar_month": averages("month"),
        "highest_months": [f"{y}-{m:02}: {v}" for y, m, v in ranked[:-6:-1]],
        "lowest_months": [f"{y}-{m:02}: {v}" for y, m, v in ranked[:5]]}


def normal_temperature(water):
    name, _, inside = _cells(water)
    return {"water": name, "units": "°C at the surface, mean of 2014-2024",
            "by_calendar_month": {month: round(fields.mean(field, inside), 1) for month, field
                                  in enumerate(fields.normal_temperature(), 1)}}


def bloom_start(water):
    name, values, _ = _cells(water)
    days = fields.map_means("bloom", values)[:, 0]
    years = ocean.read_json("bloom/manifest.json")["years"]
    found = {year: f"{date(year, 1, 1) + timedelta(days=round(float(day)) - 1):%d %B}"
             for year, day in zip(years, days) if np.isfinite(day)}
    if not found:
        raise ToolError(f"no spring bloom found in {name}")
    return {"water": name, "mean_start_by_year": found,
            "median_day_of_year": round(float(np.nanmedian(days))),
            "note": "The first day that the phytoplankton, over a week, rises above the year's "
                    "median by 5% and stays there."}


SECTION_LINES = {
    "salish": "from the Pacific through the Strait of Juan de Fuca to the South Sound",
    "hoodcanal": "along Hood Canal, from its mouth to Lynch Cove",
    "shelf": "from deep water to Long Beach, over the Washington shelf",
}
SECTION_UNITS = {"temp": "°C", "salt": "psu", "oxygen": "mg/L",
                 "along": "m/s along the line, positive towards its end"}


def depth_profile(line, variable, calendar_month=None, year=None):
    _one_of(line, "line", SECTION_LINES)
    _one_of(variable, "variable", SECTION_UNITS)
    found, depths, values = fields.section(line, variable)
    months = np.arange(len(values))
    if calendar_month:
        month = int(_number(calendar_month, "calendar_month", 1, 12))
        months = months[months % 12 == month - 1]
    if year:
        year = int(_number(year, "year", 2014, 2024))
        months = months[months // 12 == year - 2014]
    chosen = np.nanmean(values[months], axis=0)
    depth = np.abs(depths)
    places = found["places"]
    # Each station belongs to the place it is nearest to
    station = np.array([min(range(len(places)), key=lambda i: abs(places[i]["km"] - km))
                        for km in found["km"]])
    bands = {"0-10 m": (0, 10), "10-30 m": (10, 30), "30-100 m": (30, 100),
             "deeper than 100 m": (100, 1e9)}
    rows = {}
    for i, place in enumerate(places):
        near = (station == i)[:, None]
        rows[place["name"]] = {
            band: round(float(np.nanmean(chosen[inside])), 2)
            for band, (top, bottom) in bands.items()
            if (inside := near & (depth >= top) & (depth < bottom) & np.isfinite(chosen)).any()}
    return {"line": found["label"], "units": SECTION_UNITS[variable],
            "months_averaged": len(months), "by_place_and_depth": rows}


CHECK_BANDS = {"surface": "0-5 m", "upper": "5-20 m", "mid": "20-60 m", "deep": "below 60 m",
               "bottom": "near the sea floor", "column": "all depths"}
CHECK_UNITS = {"temp": "°C", "salt": "psu", "oxygen": "mmol O2/m³", "NO3": "mmol N/m³"}


@cache
def _model_check():
    return json.loads((DATA / "model-check.json").read_text())


def model_accuracy(variable, depth="surface"):
    _one_of(variable, "variable", CHECK_UNITS)
    _one_of(depth, "depth", CHECK_BANDS)
    check = _model_check()
    areas: dict[str, list] = {}
    for cell in check["cells"]:
        for half in cell["sums"].get(variable, {}).get(depth, []):
            for area in (cell["area"], "all waters"):
                areas[area] = [a + b for a, b in zip(areas.get(area, [0, 0, 0]), half)]
    return {
        "units": CHECK_UNITS[variable], "depth": CHECK_BANDS[depth],
        "years": check["years"], "measured_by": check["sources"],
        "areas": {area: {"casts": casts, "typical_error": round(math.sqrt(squared / casts), 2),
                         "model_minus_measured": round(total / casts, 2)}
                  for area, (casts, total, squared) in areas.items() if casts >= 20},
        "note": "The model's hindcast against bottles lowered from ships."}


def _turns(start, levels):
    """High and low waters of an hourly sea level: those passed, those to come"""
    passed, coming = [], []
    for hour in range(1, len(levels) - 1):
        before, level, after = levels[hour - 1:hour + 2]
        if None in (before, level, after):
            continue
        kind = ("high" if before < level >= after else
                "low" if before > level <= after else None)
        if kind:
            when = start + timedelta(hours=hour)
            turns = passed if when < timezone.now() else coming
            turns.append({"tide": kind, "at": _pacific(when),
                          "metres": round(level, 2), "feet": round(level * 3.28084, 1)})
    return passed, coming


# The model's two tide stations, and the names they are asked for by
STATIONS = {"seattle": "seattle", "toke point": "tokepoint", "tokepoint": "tokepoint"}


def sea_level(manifest, name, inside):
    """The hourly sea level in a water, whose it is and, when that is only the
    nearest station's, how far off that is"""
    found = digest.of_water(manifest, name)
    if found and found.get("sea_level_m"):
        return name, found["sea_level_m"], None
    if not manifest.get("tides"):
        raise ToolError("this forecast has no tides")
    g = fields.grid()
    lat, lon = float(g["lat"][inside].mean()), float(g["lon"][inside].mean())
    km, station = min(((km_between(lat, lon, t["lat"], t["lon"]), t)
                       for t in manifest["tides"]), key=lambda pair: pair[0])
    return station["label"], station["values"], round(km)


def _tide_now(start, levels):
    """Whether the water rises or falls now, until when, and how that turn
    compares with the others of the forecast"""
    passed, coming = _turns(start, levels)
    if not coming:
        return None
    turn = coming[0]
    ends = [t["feet"] for t in passed + coming]
    swings = [round(abs(a - b), 1) for a, b in zip(ends, ends[1:])]
    result = {"now": "rising (flood)" if turn["tide"] == "high" else "falling (ebb)",
              "until": turn["at"]}
    if passed and swings:
        result |= {"by_feet": swings[len(passed) - 1],
                   "largest_swing_of_the_forecast_feet": max(swings)}
    return result


def tide_forecast(water="seattle"):
    manifest = fields.latest()
    start = datetime.fromisoformat(manifest["start"])
    asked = str(water).strip().lower()
    result = {}
    if asked in STATIONS:
        station = next((t for t in manifest.get("tides", []) if t["id"] == STATIONS[asked]), None)
        if station is None:
            raise ToolError("this forecast has no tide there")
        name, levels = station["label"], station["values"]
    else:
        found, _, inside = _cells(water)
        name, levels, km = sea_level(manifest, found, inside)
        if km is not None:
            result["instead_of"] = (f"{found}: the nearest station, {km} km away. "
                                    "High and low water are at other times there")
    passed, coming = _turns(start, levels)
    return {"water": name, **result, **(_tide_now(start, levels) or {}),
            "already_passed": passed, "coming": coming,
            "note": "The model's hourly sea level, so times are to the nearest hour. Heights "
                    "are from about mean sea level, not the chart datum of tide tables."}


# ----------------------------------------------------------- measured samples

def _sampled(water, first_year, last_year, calendar_month):
    name, is_in = _water(water)
    first = int(_number(first_year, "first_year", 2013, 2023)) if first_year else None
    last = int(_number(last_year, "last_year", 2013, 2023)) if last_year else None
    month = int(_number(calendar_month, "calendar_month", 1, 12)) if calendar_month else None
    return name, samples.casts_in(is_in, first, last, month)


def real_samples(water, variable=None, first_year=None, last_year=None, calendar_month=None):
    if variable:
        _one_of(variable, "variable", samples.VARIABLES)
    name, chosen = _sampled(water, first_year, last_year, calendar_month)
    if not chosen:
        _, ever = _sampled(water, None, None, None)
        raise ToolError(f"nobody took samples in {name} " + (
            f"then; there are {len(ever)} casts in other years or months" if ever else
            "in this record: ask about the larger water around it"))
    result = {"water": name, **samples.summary(chosen),
              "by_depth": {v: {"units": samples.UNITS[v], **found}
                           for v in ([variable] if variable else samples.VARIABLES)
                           if (found := samples.by_depth(chosen, v))},
              "note": "Measured in bottles lowered from ships and boats, not modelled. "
                      "model_minus_measured is how far the hindcast is from the same bottles."}
    if variable:
        result["newest_cast"] = samples.newest(chosen, variable)
        years: dict[str, list] = {}
        for cast in chosen:
            depths, measured, _ = cast.profiles.get(variable, ((), (), ()))
            top = [v for z, v in zip(depths, measured) if z < 5]
            if top:
                years.setdefault(cast.day[:4], []).append(sum(top) / len(top))
        result["surface_mean_by_year"] = {
            year: round(sum(v) / len(v), 2) for year, v in years.items()}
    return result


# The samples' salinity is absolute, the forecast's practical
G_PER_KG_IN_A_PSU = 35.16504 / 35
SAMPLES_SHOWN = 5


def _now_and_measured(water, variable, chosen):
    """The forecast at the surface now, beside what the samples had there"""
    if variable not in FORECAST_UNITS:
        return None
    scale = 1 / G_PER_KG_IN_A_PSU if variable == "salt" else 1
    tops = [sum(top) / len(top) * scale for cast in chosen
            if (top := [value for z, value in zip(*cast.profiles[variable][:2]) if z < 5])]
    if not tops:
        return None
    _, _, inside = _cells(water)
    _, manifest, times = _forecast_choice(variable, "surface")
    now = fields.mean(fields.forecast_field(
        manifest, variable, "surface", fields.step_now(times)), inside)
    if now is None:
        return None
    low, high = min(tops), max(tops)
    where = "below" if now < low else "above" if now > high else "within"
    return {"units": FORECAST_UNITS[variable], "forecast_mean_of_the_water": round(now, 2),
            "measured_mean": round(sum(tops) / len(tops), 2), "measured_lowest": round(low, 2),
            "measured_highest": round(high, 2), "samples": len(tops),
            "the_forecast_is": f"{where} the range that was measured"}


def samples_against_model(water, variable="salt", year=None, calendar_month=None):
    if variable == "all":
        found = {v: run("samples_against_model", {
            "water": water, "variable": v, "year": year, "calendar_month": calendar_month})
            for v in samples.VARIABLES}
        return {v: {"for_example": one["for_example"],
                    "mark": f"(show: sample@{v}; {one['id_of_the_example']})"}
                if "for_example" in one else one for v, one in found.items()}
    _one_of(variable, "variable", samples.VARIABLES)
    name, taken = _sampled(water, year, year, calendar_month)
    can_compare = [c for c in taken if samples.off_by(c, variable) is not None]
    if not can_compare:
        ever = [c for c in _sampled(water, None, None, None)[1]
                if samples.off_by(c, variable) is not None]
        if not ever:
            raise ToolError(f"nobody took samples of {variable} in {name}: ask about the larger "
                            "water around it")
        wanted = 12 * (year or int(ever[-1].day[:4])) + (calendar_month or 6)
        near = min(ever, key=lambda c: abs(12 * int(c.day[:4]) + int(c.day[5:7]) - wanted))
        return {"water": name, "variable": variable, "units": samples.UNITS[variable],
                "samples_then": "none", "samples_in_all": len(ever),
                "nearest_in_time": samples.against_model(near, variable),
                "note": "Say that there are none from then, and give the nearest one instead."}
    which = "those asked for"
    chosen = can_compare
    if not year and not calendar_month:
        month = timezone.now().astimezone(PACIFIC).month
        season = [c for c in can_compare if (int(c.day[5:7]) - month + 1) % 12 <= 2]
        chosen = season or can_compare
        which = ("this time of year (a month either side), 2013-2023" if season else
                 "all year, 2013-2023: none were taken at this time of year")
    words = Counter(samples.in_words(variable, samples.off_by(c, variable)) for c in chosen)
    # Spread over the years, the newest among them
    count = min(SAMPLES_SHOWN, len(chosen))
    shown = [chosen[-1 - round(i * (len(chosen) - 1) / max(1, count - 1))] for i in range(count)]
    example = samples.against_model(chosen[-1], variable)
    result = {
        "water": name, "variable": variable, "units": samples.UNITS[variable],
        "for_example": f"A sample taken on {example['taken']} by {example['measured_by']}, "
                       f"{example['bottles'][0]} that day ({example['model_was']}). The model was "
                       f"close to {words['close']} of the {len(chosen)} samples from {which}.",
        "id_of_the_example": example["id"],
        "samples_compared": which, "how_many": len(chosen),
        "model_was": {word: f"{words[word]} of {len(chosen)}"
                      for word in ("close", "somewhat off", "far off")},
        "samples": [samples.against_model(cast, variable) for cast in shown],
        "note": "Each sample is set against the model's record of the past for the same place, "
                "depth and day, not against today's forecast. Close is as near as the model comes "
                "to about half of all samples everywhere (within "
                f"{samples.CLOSE[variable][0]} on average). If you name one that was close, also "
                "say how many of them were.",
    }
    try:
        now = _now_and_measured(water, variable, chosen)
    except requests.RequestException:
        now = None
    if now:
        result["surface_in_the_forecast_now_and_in_these_samples"] = now
    return result


# -------------------------------------------------------- all about one water

def _wind(manifest, inside):
    """The wind forecast at the mooring nearest to a water, now and later"""
    try:
        found = ocean.read_json(f"forecast/{manifest['date']}/moorings.json")
    except requests.RequestException:
        return None
    g = fields.grid()
    lat, lon = float(g["lat"][inside].mean()), float(g["lon"][inside].mean())
    near = [(km_between(lat, lon, m["lat"], m["lon"]), m)
            for m in found["moorings"].values() if m.get("wind")]
    if not near:
        return None
    km, mooring = min(near, key=lambda pair: pair[0])
    if km > MAX_WIND_KM:
        return None
    start, wind = datetime.fromisoformat(found["start"]), mooring["wind"]
    now = max(0, int((timezone.now() - start).total_seconds() // 3600))
    rows = {}
    for hour in range(now, len(wind["u"]), 6):
        u, v = wind["u"][hour], wind["v"][hour]
        if u is not None and v is not None:
            degrees = math.degrees(math.atan2(-u, -v)) % 360
            rows[_pacific(start + timedelta(hours=hour))] = (
                f"{round(math.hypot(u, v) * 1.944)} knots from the {COMPASS[round(degrees / 45) % 8]}")
    return rows and {"where": f"{mooring['label']}, {round(km)} km away",
                     "from": "the National Weather Service", "wind": rows}


LIVE = [("temp", "surface"), ("salt", "surface"), ("phytoplankton", "surface"),
        ("oxygen", "bottom"), ("ARAG", "surface")]


def _live_report(manifest, inside):
    """The most telling values as they are now, for a forecast without a
    digest: one map of each, as each takes a second or so to fetch"""
    def now(choice):
        variable, level = choice
        step = fields.step_now(fields.forecast_steps(manifest, variable, level))
        return fields.mean(fields.forecast_field(manifest, variable, level, step), inside)

    with ThreadPoolExecutor(len(LIVE)) as pool:
        means = list(pool.map(now, LIVE))
    area = fields.grid()["area"]
    _, plumes = plumes_now()
    covered = {p["river"]: round(100 * float(
        area[p["cells"]][inside[p["cells"]]].sum() / area[inside].sum())) for p in plumes}
    return {"only_now": {f"{variable} at the {level}, {FORECAST_UNITS[variable]}": round(value, 2)
                         for (variable, level), value in zip(LIVE, means) if value is not None},
            "river_plumes_percent_of_it_covered_now":
                {river: percent for river, percent in covered.items() if percent} or "none"}


def _forecast_report(manifest, name, inside):
    found = digest.of_water(manifest, name)
    if not found:
        return _live_report(manifest, inside)
    first = datetime.fromisoformat(manifest["start"])
    return {
        "days": [f"24 hours from {_pacific(first + timedelta(days=d))}" for d in range(3)],
        "daily_means_by_level": {
            v: {"units": FORECAST_UNITS[v], **levels} for v, levels in found["days"].items()
            if v in FORECAST_UNITS},
        "first_day_surface_extremes_as_value_lat_lon": found.get("today", {}),
        "percent_of_the_sea_floor_hypoxic_each_day": found.get("hypoxic_percent"),
        "percent_of_the_surface_corrosive_to_shells_each_day": found.get("corrosive_percent"),
        "surface_against_the_same_season_2013_2024": {
            v: {"median": usual["median"], "middle_80_percent": usual["middle_80_percent"],
                "each_day": [_rank_in_words(v, p) for p in usual["percentile"]]}
            for v, usual in found.get("usual", {}).items()} or "cannot be compared",
        "river_plumes_percent_of_it_covered_each_day": found.get("plumes") or "none",
    }


def _drifter_area(inside):
    """The drifter forecast that covers a water"""
    g = fields.grid()
    lat, lon = float(g["lat"][inside].mean()), float(g["lon"][inside].mean())
    return "willapa_grays_harbor" if lat < 47.2 and lon < -123.5 else "puget_sound"


def water_report(water):
    name, _, inside = _cells(water)
    manifest = fields.latest()
    month = timezone.now().astimezone(PACIFIC).month
    _, taken = _sampled(name, None, None, None)
    this_season = [c for c in taken if (int(c.day[5:7]) - month + 1) % 12 <= 2]
    area = _drifter_area(inside)
    beside = run("samples_against_model", {"water": name})
    report = {
        "water": name, "km2": round(float(fields.grid()["area"][inside].sum()), 1),
        "forecast": _forecast_report(manifest, name, inside),
        "tide": {k: v for k, v in run("tide_forecast", {"water": name}).items()
                 if k != "already_passed"},
        "wind": _wind(manifest, inside) or "none near",
        "depth": {k: v for k, v in run("sea_floor", {"water": name}).items()
                  if k not in ("water", "note")},
        "rivers_near": [{k: river[k] for k in ("river", "km_by_water")}
                        for river in rivers_near(inside)] or "none within reach",
        "drifters_next_24_hours": run("drift_from_now", {
            "water": name, "area": area, "hours": 24}),
        "real_samples_2013_2023": {
            **samples.summary(taken),
            "at_this_time_of_year": {
                v: samples.by_depth(this_season, v) for v in ("temp", "salt", "oxygen", "NO3")}
            if this_season else "none",
        } if taken else "none were taken in it",
        "one_real_sample_for_the_answer": {
            "salinity": beside["for_example"],
            "mark": f"(show: sample@salt; {beside['id_of_the_example']})",
        } if "for_example" in beside else "none",
        "note": "The forecast and drifters are modelled; the samples were measured. The tide's "
                "heights are from about mean sea level. Say what connects these, not all of them.",
    }
    return report


def notable_now():
    manifest = fields.latest()
    found = digest.read(manifest)
    if not found:
        raise ToolError("not worked out for this forecast: use rank_waters_now")
    rows = [{**{k: v for k, v in row.items() if k != "percentile_for_the_season"},
             **({"against_the_season": _rank_in_words(
                 row["variable"], row["percentile_for_the_season"])} if "variable" in row else {})}
            for row in found["notable"]]
    return {"forecast_from": manifest["start"], "notable": rows,
            "note": "Compared are daily surface means. 100% is beyond anything in that record. "
                    "`forecast` has one value for each day."}


# ------------------------------------------------------------------- general

def find_place(name):
    found = find(str(name))
    if not found:
        raise ToolError("no such place in the site's list: use coordinates you know, "
                        "and say that you did")
    return {"places": found}


def list_data():
    archive = {}
    for area, filename in AREAS.items():
        kept = DriftForecast.objects.filter(tracks_filename=filename)
        latest = kept.annotate(n=Count("tracks")).first()
        archive[area] = {"forecasts": kept.count(), **({
            "oldest_release": kept.last().start.isoformat(),
            "newest_release": latest.start.isoformat(),
            "newest_ends": latest.times[-1].isoformat(),
            "drifters_in_newest": latest.n,
        } if latest else {})}
    return {
        "drifter_forecast_archive": archive,
        "tide_forecast": "the next three days in any water",
        "forecast_conditions": "three days from " + fields.latest()["start"] + ", from Oregon to "
                               "northern Vancouver Island, at " + ", ".join(LEVELS) + " (m)",
        "how_usual": "any water's surface, or oxygen at the bottom, in this season of 2013-2024",
        "ocean_history": "daily surface averages of any water, 2013-01-01 to 2024-12-31",
        "long_term_trend, find_events, what_goes_together": "worked out from the same daily "
                                                             "averages, 2013 to 2024",
        "monthly_history": "2014 to 2024: " + ", ".join(MONTHLY),
        "low_oxygen_area": "monthly, 2014 to 2024",
        "bloom_start": "every spring, 2013 to 2024",
        "depth_profile": "monthly along three lines, 2014 to 2024",
        "real_samples": "measured in bottles, 2013 to 2023: " + ", ".join(samples.VARIABLES),
        "model_accuracy": "against those samples",
    }


_CIRCLE = {
    "lat": {"type": "NUMBER"},
    "lon": {"type": "NUMBER", "description": "negative: west"},
    "radius_km": {"type": "NUMBER", "description": "0.1 to 50, default 3"},
    "area": {"type": "STRING", "enum": list(AREAS)},
    "first_date": {"type": "STRING", "description":
                   "YYYY-MM-DD (UTC) of release. Leave out both dates for the latest forecast"},
    "last_date": {"type": "STRING", "description": "YYYY-MM-DD (UTC)"},
}
_WATER = {
    "water": {"type": "STRING", "description":
              "a bay, strait or channel, such as Dabob Bay; a basin: Hood Canal, Main Basin, "
              "South Sound, Whidbey Basin or Admiralty Inlet; Puget Sound or Salish Sea for all "
              "of it; on the open coast: Oregon shelf, Washington shelf, Vancouver Island shelf, "
              "Open ocean, Open ocean off Washington; or everywhere"},
    "area": _CIRCLE["area"], "first_date": _CIRCLE["first_date"],
    "last_date": _CIRCLE["last_date"],
}
_FORECAST = {
    "variable": {"type": "STRING", "enum": list(FORECAST_UNITS), "description":
                 "PH is acidity, ARAG aragonite saturation, NO3 nitrate, zeta the "
                 "height of the water: the tide, which differs from place to place"},
    "level": {"type": "STRING", "enum": LEVELS, "description":
              "metres deep, surface (default) or bottom"},
}
_YEAR = {"type": "INTEGER", "description": "2014 to 2024. Leave out to compare the years"}


def _tool(function, description, properties=None, required=()):
    declaration = {"name": function.__name__, "description": description}
    if properties:
        declaration["parameters"] = {
            "type": "OBJECT", "properties": properties, "required": list(required)}
    return function, declaration


_TOOLS = [
    _tool(water_report,
          "Everything about one water at once: its forecast at every depth and whether that is "
          "usual for the season, tide, wind, river plumes, where its water drifts, and the real "
          "samples taken there. Start here for a question about how a water is, or what is "
          "going on in it.", {"water": _WATER["water"]}, ["water"]),
    _tool(notable_now, "What stands out in the forecast over all waters: the most unusual for "
          "the season, and low oxygen. For questions such as what is interesting now."),
    _tool(list_data, "What data there is and which dates it covers."),
    _tool(find_place, "Coordinates of a named bay, inlet, strait or city.",
          {"name": {"type": "STRING"}}, ["name"]),
    _tool(drifters_released_near,
          "Where surface water from a place goes: the simulated drifters released within a "
          "radius of a point, and where they are after 24, 48 and 72 hours.",
          _CIRCLE, ["lat", "lon", "area"]),
    _tool(drifters_released_in,
          "The same for all the drifters released in a named water. Best when the question "
          "names one.", _WATER, ["water", "area"]),
    _tool(drifters_arriving_in,
          "Where the drifters that come into a named water were released, and after how many "
          "hours they arrive. Best when the question names a water.",
          _WATER, ["water", "area"]),
    _tool(drift_from_now,
          "What the water now in a named water does over the next hours: how much of it stays, "
          "where the rest goes, how far and how fast.",
          {"water": _WATER["water"], "area": _CIRCLE["area"],
           "hours": {"type": "NUMBER", "description": "1 to 72, default 12"}},
          ["water", "area"]),
    _tool(water_speed,
          "How fast the surface water moves in a named water in the latest forecast: the "
          "fastest, when and where, and the typical speed.",
          {"water": _WATER["water"], "area": _CIRCLE["area"]}, ["water", "area"]),
    _tool(find_drifters,
          "Finds single drifters: the longest or shortest paths of all, or of those released in, "
          "passing through or ending in a water, with where and when each starts and ends. For "
          "any question about one drifter, a path, or the longest or furthest. Combine the "
          "waters for questions such as: does any go from the South Sound to Admiralty Inlet?",
          {**{key: _WATER["water"] for key in ("released_in", "passes_through", "ends_in")},
           "order": {"type": "STRING", "enum": ["longest", "shortest"],
                     "description": "default longest"},
           "first_date": _WATER["first_date"], "last_date": _WATER["last_date"]}),
    _tool(compare_waters,
          "Compares the waters by the drifters released in them, over the latest forecast: "
          "gives medians for each. For questions such as from which water drifters go furthest, "
          "or where water stays the longest. For single drifters use find_drifters.",
          {"by": {"type": "STRING", "enum": list(COMPARISONS)}, "area": _CIRCLE["area"]},
          ["by", "area"]),
    _tool(drifters_arriving_near,
          "Where the surface water reaching a place comes from: the drifters released "
          "elsewhere that come within a radius of a point, from where and how soon.",
          _CIRCLE, ["lat", "lon", "area"]),
    _tool(tide_forecast, "High and low tides in a named water over the latest forecast.",
          {"water": {**_WATER["water"], "description": _WATER["water"]["description"] +
                     "; or seattle or tokepoint for the tide there"}}, ["water"]),
    _tool(real_samples,
          "What was really measured in a water, 2013-2023: how many samples, when, by whom, the "
          "values at each depth, and how far the model is from them. With a variable also the "
          "newest cast and the means of each year.",
          {"water": _WATER["water"],
           "variable": {"type": "STRING", "enum": samples.VARIABLES, "description":
                        "leave out for all; DIC is dissolved inorganic carbon"},
           "first_year": {"type": "INTEGER", "description": "2013 to 2023"},
           "last_year": {"type": "INTEGER", "description": "2013 to 2023"},
           "calendar_month": {"type": "INTEGER", "description": "1 to 12"}}, ["water"]),
    _tool(samples_against_model,
          "Single real samples in a water, each with its date and who took it, beside the model's "
          "value for the same place, depth and day, with how close the model was; and the forecast "
          "now beside what was measured. For whether the model can be trusted there, and to back "
          "up or question an answer with a real measurement. This time of year unless told.",
          {"water": _WATER["water"],
           "variable": {"type": "STRING", "enum": [*samples.VARIABLES, "all"], "description":
                        "default salt; all gives one sample for each"},
           "year": {"type": "INTEGER", "description": "2013 to 2023"},
           "calendar_month": {"type": "INTEGER", "description": "1 to 12"}}, ["water"]),
    _tool(forecast_conditions,
          "Temperature, salinity, oxygen, plankton, nitrate or acidity of a named water in the "
          "latest forecast: now and over the next days, and where it is highest and lowest.",
          {"water": _WATER["water"], **_FORECAST}, ["water", "variable"]),
    _tool(rank_waters_now,
          "Which waters are the warmest, saltiest, most acidic and so on now, and which least.",
          {**_FORECAST, "within": {"type": "STRING", "description":
                                   "a larger water to look in, such as Puget Sound; default "
                                   "everywhere"}}, ["variable"]),
    _tool(river_plumes,
          "Patches of fresh water at the surface now, and the river each probably comes from; "
          "with a water, those in it and where it is freshest and saltiest. For questions about "
          "plumes, fresh or salty patches, and where a river's water is.",
          {"water": {**_WATER["water"], "description":
                     _WATER["water"]["description"] + ". Leave out for all plumes"}}),
    _tool(how_usual,
          "Whether something is common, normal or rare for the time of year in a water: the same "
          "season in every year of the 2013-2024 hindcast, how often it was below or above a "
          "value you give, in which years, and where the forecast ranks. Call it before saying "
          "that anything is usual, typical, common, rare or unusual, unless another tool's result "
          "has compared it already. There is no such record of pH, aragonite, plumes, tides or "
          "drifters.",
          {"water": _WATER["water"],
           "variable": {"type": "STRING", "enum": [*UNITS, "bottom_oxygen"], "description":
                        "at the surface, but for bottom_oxygen"},
           "below": {"type": "NUMBER", "description":
                     "how often it was below this, such as today's value or a limit"},
           "above": {"type": "NUMBER", "description": "how often it was above this"}},
          ["water", "variable"]),
    _tool(ocean_history,
          "Daily surface averages of any water from the 2013-2024 hindcast. calendar_month "
          "averages each month over all the years (the seasonal cycle, and what is normal).",
          {"variable": {"type": "STRING", "enum": list(UNITS)},
           "water": {**_WATER["water"], "description": _WATER["water"]["description"] +
                     "; or columbia for the box of the Columbia River's plume"},
           "group_by": {"type": "STRING", "enum": ["day", "month", "year", "calendar_month"]},
           "start_date": {"type": "STRING", "description": "YYYY-MM-DD"},
           "end_date": {"type": "STRING", "description": "YYYY-MM-DD"}},
          ["variable", "water", "group_by"]),
    _tool(long_term_trend,
          "Whether a water is getting warmer, colder, fresher, lower in oxygen and so on over "
          "2013-2024: the change per decade, its uncertainty and whether it is clear. For any "
          "question about a trend or a change over the years.",
          {"water": _WATER["water"],
           "variable": {"type": "STRING", "enum": [*UNITS, "bottom_oxygen"], "description":
                        "at the surface, but for bottom_oxygen"},
           "calendar_month": {"type": "INTEGER", "description":
                              "1 to 12, for one month of each year. Leave out for all"}},
          ["water", "variable"]),
    _tool(find_events,
          "Finds spells of 5 days or more in 2013-2024 when a water's surface was far from usual "
          "for the date, such as marine heatwaves (temp, high) and cold spells: the longest, "
          "with dates and peaks, and the days of them in each year.",
          {"water": _WATER["water"],
           "variable": {"type": "STRING", "enum": list(UNITS)},
           "kind": {"type": "STRING", "enum": ["high", "low"], "description": "default high"},
           "limit": {"type": "NUMBER", "description":
                     "a fixed value to be above (high) or below (low), in place of what is usual"},
           "year": {"type": "INTEGER", "description": "2013 to 2024. Leave out for all"}},
          ["water", "variable"]),
    _tool(what_goes_together,
          "Whether two variables, or two waters, move together from day to day in 2013-2024 "
          "apart from the seasons, how strongly, and which comes first by how many days. For "
          "questions such as: does plankton rise after nitrate falls? Does Admiralty Inlet warm "
          "before Hood Canal?",
          {"water": _WATER["water"],
           "variable": {"type": "STRING", "enum": list(UNITS)},
           "other_variable": {"type": "STRING", "enum": list(UNITS), "description":
                              "may be the same one, with other_water"},
           "other_water": {"type": "STRING", "description":
                           "the water of other_variable; default the same water"},
           "max_lag_days": {"type": "INTEGER", "description": "0 to 90, default 30"}},
          ["water", "variable", "other_variable"]),
    _tool(monthly_history,
          "Monthly record of any water, 2014-2024: how much warmer or colder than normal its "
          "surface was (marine heatwaves), the oxygen at its sea floor, or its mean current.",
          {"what": {"type": "STRING", "enum": list(MONTHLY)}, "water": _WATER["water"],
           "year": _YEAR}, ["what", "water"]),
    _tool(normal_temperature, "The usual surface temperature of any water in each month.",
          {"water": _WATER["water"]}, ["water"]),
    _tool(bloom_start, "When the spring plankton bloom began in any water, 2013-2024.",
          {"water": _WATER["water"]}, ["water"]),
    _tool(depth_profile,
          "How temperature, salinity, oxygen or the current change with depth along a line: "
          + "; ".join(f"{k} is {v}" for k, v in SECTION_LINES.items()) + ". Monthly means, "
          "2014-2024.",
          {"line": {"type": "STRING", "enum": list(SECTION_LINES)},
           "variable": {"type": "STRING", "enum": list(SECTION_UNITS)},
           "calendar_month": {"type": "INTEGER", "description": "1 to 12"}, "year": _YEAR},
          ["line", "variable"]),
    _tool(model_accuracy,
          "How far the model is from what was measured, by area.",
          {"variable": {"type": "STRING", "enum": list(CHECK_UNITS)},
           "depth": {"type": "STRING", "enum": list(CHECK_BANDS)}}, ["variable"]),
    _tool(sea_floor,
          "How deep a water is: its deepest point and where that is, its mean depth and, for a "
          "larger one, its deepest parts. Without a water: everywhere in the model.",
          {"water": _WATER["water"]}),
    _tool(low_oxygen_area, "How much of a region's sea floor is low in oxygen (hypoxic below 2 mg/L).",
          {"region": {"type": "STRING", "enum": HYPOXIA_REGIONS},
           "threshold_mg_l": {"type": "INTEGER", "description": "2, 3 or 5"},
           "year": _YEAR}, ["region"]),
]
# Not looked up but asked back: the conversation ends its turn with it
ASK_READER = "ask_reader"
DECLARATIONS = [*(declaration for _, declaration in _TOOLS), {
    "name": ASK_READER,
    "description": "Ask the reader which of a few things they mean, instead of answering. Only "
                   "when the question, the conversation and what they picked do not tell, such "
                   "as for a name that several waters share. They pick one of the choices.",
    "parameters": {"type": "OBJECT", "required": ["question", "choices"], "properties": {
        "question": {"type": "STRING", "description": "One short question"},
        "choices": {"type": "ARRAY", "items": {"type": "STRING"}, "description":
                    "2 to 6 of them. For waters exactly their names, as the tools give them"}}},
}]
_FUNCTIONS = {declaration["name"]: function for function, declaration in _TOOLS}


# These do not read the database, whose connections belong to one thread
_SIDE_BY_SIDE = {f.__name__ for f in (
    notable_now, find_place, tide_forecast, real_samples, samples_against_model,
    forecast_conditions, rank_waters_now, river_plumes, how_usual, ocean_history,
    long_term_trend, find_events, what_goes_together,
    monthly_history, normal_temperature, bloom_start, depth_profile, model_accuracy,
    low_oxygen_area, sea_floor)}


def run_all(calls) -> list[dict]:
    """The results of several (name, arguments), looked up at the same time"""
    with ThreadPoolExecutor(8) as pool:
        waiting = [pool.submit(run, *call) if call[0] in _SIDE_BY_SIDE else None
                   for call in calls]
        here = [None if later else run(*call) for later, call in zip(waiting, calls)]
        return [later.result() if later else now for later, now in zip(waiting, here)]


def run(name, arguments) -> dict:
    """A tool's result, or {"error": ...} for the model to read"""
    function = _FUNCTIONS.get(name)
    if function is None:
        return {"error": f"there is no tool {name}"}
    try:
        bound = signature(function).bind(**(arguments or {}))
    except TypeError as error:
        return {"error": f"wrong arguments: {error}"}
    try:
        return function(*bound.args, **bound.kwargs)
    except ToolError as error:
        return {"error": str(error)}
    except requests.RequestException:
        return {"error": "the data could not be read just now"}
