"""What the assistant can look up. Each tool only reads, checks its own
arguments, and returns a small summary: the model never sees the database,
and never writes a query."""

import json
import math
from calendar import month_name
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

from world.model_topics import TOPICS
from world.models import DriftForecast

from . import buoys, digest, fields, how, lines, ocean, samples
from .places import find, km_between
from .plumes import COMPASS, plumes_now, rivers_near
from .regions import DATA, UNNAMED, region_at, regions, water_name
from .waters import UnknownWater, find_land, find_water, lands, waters_round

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


def _digest_of(manifest, name) -> dict:
    """What the pipeline worked out for a water, by its name on the map"""
    found = digest.read(manifest)["waters"].get(name)
    if found is None:
        raise ToolError(f"the forecast's digest has nothing about {name}: the ocean pipeline has "
                        "to run again. Say that this is missing just now")
    return found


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
    newest = list(kept[:1])
    if not first_date and not last_date:
        chosen = newest
    else:
        first = _day(first_date or last_date, "first_date")
        last = _day(last_date or first_date, "last_date")
        chosen = list(kept.filter(start__date__gte=first,
                                  start__date__lte=last)[:MAX_FORECASTS + 1])
        if len(chosen) > MAX_FORECASTS:
            raise ToolError(f"at most {MAX_FORECASTS} forecasts at a time: narrow the dates")
        if not chosen and newest and last > newest[0].start.date():
            raise ToolError(
                "the dates are those of release, not the days asked about, and none are released "
                "then yet. Leave both dates out: the latest forecast covers from "
                f"{_pacific(newest[0].start)} to {_pacific(newest[0].times[-1])}")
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


LATER_HOURS = (24, 48, 72)


def _later(forecast, paths):
    """Where a group of drifters is one, two and three days after its release"""
    result = {}
    for hours in LATER_HOURS:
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


def _passing(forecast, point, radius):
    """The drifters released elsewhere that come within a circle"""
    return (forecast.tracks
            .annotate(line=Cast("path", LineStringField(srid=4326, geography=True)))
            .filter(line__dwithin=(point, D(km=radius)))
            .exclude(release__dwithin=(point, D(km=radius))))


# Where the drifters of the page's forecast end up, for the links of an answer
# (cited.py): the model does not read it
DRIFTER_GROUPS = "drifter_groups"


def _group(name, begin, until, ends) -> dict:
    return {"water": name, "from": begin.isoformat(), "to": until.isoformat(), "ends": ends}


NONE_RELEASED = ("None are released there. Say so in passing, and tell about those that pass through: "
                 "a mark with drifters shows them, from where they come in.")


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
            row["pass_through_later"] = _passing(forecast, point, radius).count()
        results.append(row)
    return {"in": water_name(lat, lon), "forecasts": results,
            **({} if any(row["drifters"] for row in results) else {"note": NONE_RELEASED})}


def drifters_released_in(water, area="puget_sound", first_date=None, last_date=None):
    name, is_in = _water(water)
    results, groups = [], []
    [newest] = _forecasts(area, None, None)
    for forecast in _forecasts(area, first_date, last_date):
        paths = [path for path, where in _paths(forecast) if is_in(where[0])]
        later = _later(forecast, paths) if paths else {}
        results.append({"released": forecast.start.isoformat(), "drifters": len(paths),
                        **(later or _arriving(forecast, is_in))})
        if forecast == newest:
            groups = [_group(name, forecast.start, forecast.start + timedelta(hours=hours),
                             later[key]["waters"])
                      for hours in LATER_HOURS if (key := f"after_{hours}_hours") in later]
    return {"water": name, "forecasts": results, DRIFTER_GROUPS: groups,
            **({} if any(row["drifters"] for row in results) else {"note": NONE_RELEASED})}


def _arriving(forecast, is_in):
    """The drifters released elsewhere that come into a water"""
    came = []
    for path, where in _paths(forecast):
        first = next((i for i, region in enumerate(where) if is_in(region)), 0)
        if first:
            hours = (forecast.times[first] - forecast.start).total_seconds() / 3600
            came.append((path[0], hours))
    row = {"drifters_released_outside_that_come_in": len(came)}
    if came:
        hours = [h for _, h in came]
        row["released_from"] = _where([start for start, _ in came])["waters"]
        row["hours_until_arrival"] = {
            "first": min(hours), "median": median(hours), "last": max(hours)}
    return row


def drifters_arriving_in(water, area="puget_sound", first_date=None, last_date=None):
    name, is_in = _water(water)
    return {"water": name, "forecasts": [
        {"released": forecast.start.isoformat(), **_arriving(forecast, is_in)}
        for forecast in _forecasts(area, first_date, last_date)]}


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
    ends_in = _where(ends)["waters"]
    return {
        "water": name, "from": _pacific(forecast.times[first]),
        "to": _pacific(forecast.times[last]), "drifters": len(paths),
        "percent_still_in_it": round(100 * sum(
            is_in(region_at(lat, lon)) for lon, lat in ends) / len(ends)),
        "ends_in": ends_in,
        "median_km_travelled": round(median(travelled), 1),
        "median_km_from_where_it_was": round(median(
            km_between(p[0][1], p[0][0], p[-1][1], p[-1][0]) for p in paths), 1),
        "typical_speed": _speed(median(travelled) / lasting),
        DRIFTER_GROUPS: [_group(name, forecast.times[first], forecast.times[last], ends_in)],
    }


# What to show on the map for a tool's result, as in a mark (scenes.py)
MARK = "show_on_the_map"
SPEED_HOURS = 3


def _latest_drifters(areas):
    """The latest forecast of each area, and, for a result, which have none"""
    forecasts, missing = [], {}
    for area in areas:
        try:
            forecasts += _forecasts(area, None, None)
        except ToolError as error:
            missing[area] = error
    if not forecasts:
        raise next(iter(missing.values()))
    return forecasts, {"no_drifter_forecast_for": list(missing)} if missing else {}


def water_speed(water="everywhere"):
    name, is_in = _water(water)
    # Of all drifters also those in water without a name
    is_everywhere = name == "Everywhere"
    forecasts, missing = _latest_drifters(AREAS)
    steps = [(speed, moment, path[i], where[i], f"{forecast.id}-{number}", where[0])
             for forecast in forecasts
             for number, (path, where) in enumerate(_paths(forecast))
             for i, (speed, moment) in enumerate(zip(_steps(forecast, path), forecast.times))
             if is_everywhere or is_in(where[i])]
    if not steps:
        raise ToolError(f"no drifter of the latest forecast is ever in {name}")

    def fastest(steps):
        if not steps:
            return None
        speed, moment, (lon, lat), region, drifter, start = max(steps, key=lambda step: step[0])
        return {"id": drifter, "hour": moment.isoformat(), **_speed(speed),
                "in_the_hour_from": _pacific(moment),
                "in": region["name"] if region else UNNAMED,
                "drifter_released_in": start["name"] if start else UNNAMED,
                "lat": round(lat, 3), "lon": round(lon, 3)}

    now = timezone.now()
    # Drifters in the water some hours before it is fastest, until after it
    peak = max([step for step in steps if step[1] >= now] or steps, key=lambda step: step[0])[1]
    begin, end = (peak + timedelta(hours=h) for h in (-SPEED_HOURS, SPEED_HOURS))
    return {
        "water": name,
        MARK: f"drifters; {name}; {begin.isoformat()} to {end.isoformat()}",
        "forecast_from": _pacific(min(forecast.start for forecast in forecasts)),
        "forecast_to": _pacific(max(forecast.times[-1] for forecast in forecasts)),
        **missing,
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
    found, missing = [], []
    for area in AREAS:
        try:
            forecasts = _forecasts(area, first_date, last_date)
        except ToolError as error:
            missing.append(error)
            continue  # the other area may have some
        for forecast in forecasts:
            for number, (path, where) in enumerate(_paths(forecast)):
                parts = {"released_in": where[:1], "passes_through": where,
                         "ends_in": where[-1:]}
                if all(any(map(is_in, parts[key])) for key, (_, is_in) in asked.items()):
                    found.append((_length(path), _straight(path), forecast, number, path, where))
    if len(missing) == len(AREAS):
        raise missing[0]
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
                    "start straight to the end."}


def drifter_paths(ids, around=None) -> dict:
    """The paths of drifters by the ids that find_drifters and water_speed give
    them: some hours `around` a moment, or all"""
    rows = []
    for text in ids:
        forecast_id, _, number = text.partition("-")
        try:
            forecast = DriftForecast.objects.get(id=int(forecast_id))
            path, where = _paths(forecast)[int(number)]
        except (ValueError, IndexError, DriftForecast.DoesNotExist):
            raise ToolError(f"there is no drifter {text}")
        rows.append((forecast, path, where))
    forecast = rows[0][0]
    if any(other.id != forecast.id for other, _, _ in rows):
        raise ToolError("drifters of different forecasts")
    shown = [i for i, time in enumerate(forecast.times)
             if around is None or abs(time - around) <= timedelta(hours=SPEED_HOURS)]
    if len(shown) < 2:
        raise ToolError("the forecast does not have those hours")
    part = slice(shown[0], shown[-1] + 1)
    paths = [path[part] for _, path, _ in rows]
    at = 0 if around is None else min(shown, key=lambda i: abs(forecast.times[i] - around))
    return {"times": forecast.times[part], "paths": paths,
            # The water it is in at first, or at that moment
            "in": [where[at] for _, _, where in rows],
            "km": [[round(_length(path), 1), round(_straight(path), 1)] for path in paths]}


def compare_waters(by, area=None):
    key = COMPARISONS[_one_of(by, "by", COMPARISONS)]
    forecasts, missing = _latest_drifters([area] if area else AREAS)
    forecast = forecasts[0]
    hours = (forecast.times[-1] - forecast.start).total_seconds() / 3600
    groups = {}
    for path, where in (row for forecast in forecasts for row in _paths(forecast)):
        start, end = ((r["name"] if r else UNNAMED) for r in (where[0], where[-1]))
        groups.setdefault(start, []).append((_length(path), _straight(path), end == start))
    rows = [{
        "released_in": name, "drifters": len(group),
        "median_km_travelled": round(median(g[0] for g in group), 1),
        "median_km_from_start": round(median(g[1] for g in group), 1),
        "percent_ending_where_released": round(100 * sum(g[2] for g in group) / len(group)),
    } for name, group in groups.items() if len(group) >= MIN_DRIFTERS and name != UNNAMED]
    rows.sort(key=lambda row: -row[key])
    return {"released": _pacific(forecast.start), "hours": hours, **missing,
            "sorted_by": key, "most": rows[:8], "least": rows[8:][-5:],
            "note": f"Only waters where at least {MIN_DRIFTERS} drifters are released."}


def drifters_arriving_near(lat, lon, radius_km=3, area="puget_sound",
                           first_date=None, last_date=None):
    point, radius = _circle(lat, lon, radius_km)
    results = []
    for forecast in _forecasts(area, first_date, last_date):
        passing = list(_passing(forecast, point, radius))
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


def forecast_conditions(variable, water="everywhere", level="surface"):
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
        # Not only now: "the warmest it gets"
        **{f"{name}_at_those_times": max(
            ({**_spot(field, inside, pick), "at": _pacific(times[step])}
             for step, field in zip(steps, maps)), key=lambda spot: sign * spot["value"])
           for name, pick, sign in (("highest", np.argmax, 1), ("lowest", np.argmin, -1))},
    }


# Depths that a cross-section is told at, m, down to its sea floor
TOLD_DEPTHS = [0, 5, 10, 20, 30, 50, 75, 100, 150, 200, 300, 500, 1000, 1500, 2000]
# It is told in so many stretches, from one end to the other
STRETCHES = 5


def cross_section(water, variable="salt", way=None):
    _one_of(variable, "variable", lines.VARIABLES)
    if way is not None:
        _one_of(way, "way", [lines.ALONG, lines.ACROSS])
    name, values, _ = _cells(water)
    line = lines.line_for(name, values, way)
    if line is None:
        raise ToolError(f"no line is laid through {name}: do not offer a cross-section of it")
    manifest = fields.latest()
    found = lines.section_now(manifest, line, variable)
    if found is None:
        raise ToolError("this forecast has no cross-sections: use the other tools, and say that "
                        "one cannot be drawn just now")
    _, at, floor, by_level = found
    deepest = float(np.nanmax(floor))
    told = [d for d in TOLD_DEPTHS if d < deepest]
    grid = lines.profiles(by_level, floor, told)
    bottom = by_level[np.inf]

    def spot(pick):
        # Also the sea floor itself
        everything = np.column_stack([grid, bottom])
        station, k = np.unravel_index(pick(everything), everything.shape)
        return {"value": round(float(everything[station, k]), 2),
                "metres_deep": round(float(floor[station]) if k == len(told) else told[k]),
                "km_from_the_start": round(float(at.km[station]), digits or None),
                "in": regions()[at.waters[station] - 1]["name"]}

    # Many are a few kilometres long
    digits = 0 if at.km[-1] > 20 else 1
    stretches = []
    edges = np.linspace(0, at.km[-1], STRETCHES + 1)
    for begin, end in zip(edges, edges[1:]):
        inside = (at.km >= begin) & (at.km <= end)
        if not inside.any():
            continue
        most = Counter(at.waters[inside].tolist()).most_common(1)[0][0]
        stretches.append({
            "km": f"{begin:.{digits}f} to {end:.{digits}f}", "mostly_in": regions()[most - 1]["name"],
            "deepest_m": round(float(floor[inside].max())),
            "by_metres_deep": {str(d): round(float(np.nanmean(grid[inside, k])), 2)
                               for k, d in enumerate(told)
                               # Of most of it, not of one hole
                               if np.isfinite(grid[inside, k]).mean() >= 0.3},
            "at_the_sea_floor": round(float(np.nanmean(bottom[inside])), 2)})
    # Only where the water is deep enough for both ends, or the mean jumps
    steps = [(abs(float(np.nanmean(grid[both, k + 1] - grid[both, k]))) / (told[k + 1] - told[k]), k)
             for k in range(len(told) - 1)
             if (both := np.isfinite(grid[:, k]) & np.isfinite(grid[:, k + 1])).mean() >= 0.3]
    fastest = max(steps, default=None)
    begins = fields.section_steps(manifest)[fields.step_now(fields.section_steps(manifest))]
    return {
        "water": name, "line": line.label, "line_id": line.id, "goes": line.way,
        "starts_at": line.ends[0], "ends_at": line.ends[1], "km_long": round(float(at.km[-1]), digits or None),
        "at": _pacific(begins), "units": FORECAST_UNITS[variable],
        "from_start_to_end": stretches,
        **({"changes_fastest_between_metres_deep": [told[fastest[1]], told[fastest[1] + 1]]}
           if fastest and fastest[0] > 0 else {}),
        "bottom_minus_surface": round(float(np.nanmean(bottom - grid[:, 0])), 2),
        "highest": spot(np.nanargmax), "lowest": spot(np.nanargmin),
        "note": "The forecast now. LiveOcean publishes it at a dozen depths, "
                "every 4 hours; between them it is a straight line."}


# A water of a few cells says more about the shore than about the water
LEAST_CELLS = 20


def _large(values) -> list[int]:
    """Of some waters, by number, those large enough to be compared"""
    counts = np.bincount(fields.grid()["water"], minlength=len(regions()) + 1)
    return [i for i in sorted(values) if counts[i] >= LEAST_CELLS]


def _ranked(found, digits, count=6) -> dict:
    """Waters by some value, {number: value}, the highest and the lowest"""
    rows = sorted(((v, regions()[i - 1]["name"]) for i, v in found.items() if np.isfinite(v)),
                  reverse=True)
    row = "{1}: {0:.{digits}f}".format
    return {"highest": [row(*r, digits=digits) for r in rows[:count]],
            "lowest": [row(*r, digits=digits) for r in reversed(rows[count:][-count:])]}


def rank_waters_now(variable, level="surface", within="everywhere"):
    level, manifest, times = _forecast_choice(variable, level)
    name, values, inside = _cells(within)
    step = fields.step_now(times)
    field = fields.forecast_field(manifest, variable, level, step)
    means = fields.means_by_water(field)
    large = _large(values)
    rows = sorted(((round(float(means[i]), 2), regions()[i - 1]["name"]) for i in large
                   if np.isfinite(means[i])), reverse=True)
    if not rows:
        raise ToolError(f"nothing in {name} at that level")
    row = "{1}: {0}".format
    return {"at": _pacific(times[step]), "within": name, "level": level,
            "units": FORECAST_UNITS[variable], "waters_compared": len(rows),
            "highest": [row(*r) for r in rows[:8]],
            "lowest": [row(*r) for r in reversed(rows[8:][-8:])],
            "highest_spot": _spot(field, inside, np.argmax),
            "lowest_spot": _spot(field, inside, np.argmin),
            "note": "The lists are averages over each water, only of those with at least "
                    f"{LEAST_CELLS} of the model's cells. The spots are the very highest and "
                    "lowest of all, in waters of any size: a small one can be beside a river."}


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

ONE_AVERAGE = ("One average over all of the model's sea, most of it open ocean. It does not tell which "
               "water is the highest or lowest: never name one from it.")


def ocean_history(variable, group_by, water="everywhere", start_date="2013-01-01",
                  end_date="2024-12-31"):
    _one_of(variable, "variable", UNITS)
    _one_of(group_by, "group_by", ["day", "month", "year", "calendar_month"])
    start, end = _day(start_date, "start_date"), _day(end_date, "end_date")
    if water in REGIONS:
        name = water
        first, series = ocean.daily_series(variable)
        values = series[water]
    else:
        name, chosen, _ = _cells(water)
        first, values = fields.daily(variable, chosen)
    rows = ocean.grouped(first, values, start, end, group_by)
    if not rows:
        raise ToolError("no data for those dates: the record is 2013-01-01 to 2024-12-31")
    if len(rows) > MAX_ROWS:
        raise ToolError(f"that is {len(rows)} rows, at most {MAX_ROWS}: "
                        "group by a longer period or narrow the dates")
    return {"water": name, "units": UNITS[variable], "surface_averages": rows,
            **({"note": ONE_AVERAGE} if name == "Everywhere" else {})}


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


def how_usual(variable, water="everywhere", below=None, above=None):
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

    report = _digest_of(fields.latest(), name)
    key, level = ("oxygen", "bottom") if variable == "bottom_oxygen" else (variable, "surface")
    forecast = report.get("days", {}).get(key, {}).get(level)
    if forecast:
        scale = MMOL_PER_MG if variable == "bottom_oxygen" else 1
        result["forecast_each_day"] = [
            None if v is None else round(v / scale, 2) for v in forecast]
    ranked = report.get("usual", {}).get(variable)
    result["forecast_each_day_against_the_record"] = [
        _rank_in_words(variable, p) for p in ranked["percentile"]] if ranked else (
        "not known: the forecast's model differs from the record's in this. Tell what the "
        "record says, not whether the forecast is unusual")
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


def how_it_is_worked_out(about, water=None, in_detail=False):
    _one_of(about, "about", list(TOPICS))
    name, inside = None, None
    if water:
        # Also one without cells: that is how the model handles it
        name, is_in = _water(water)
        inside = fields.cells_in(i for i, region in enumerate(regions(), 1) if is_in(region))
    found = how.explain(about, name, inside, in_detail is True)
    if found is None:
        raise ToolError("there is no note on that yet: say that you cannot tell how the model "
                        "does it, and give general knowledge only as such")
    return found


def low_oxygen_area(region="all", threshold_mg_l=2, year=None):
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


def monthly_history(what, water="everywhere", year=None):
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
    if len(large := _large(values)) > 1:
        # Which of its waters: the average over all of them does not tell
        each = {i: fields.map_means(dataset, [i], start - 2014 if year else None)[:, 0]
                * (100 if what == "surface_current" else 1) for i in large}
        each = {i: v for i, v in each.items() if np.isfinite(v).any()}
        result["its_waters_on_average"] = _ranked(
            {i: float(np.nanmean(v)) for i, v in each.items()}, digits)
        for word, pick, best in (("highest", np.nanargmax, max), ("lowest", np.nanargmin, min)):
            value, at, i = best((float(v[pick(v)]), int(pick(v)), i) for i, v in each.items())
            result[f"{word}_month_of_any_water"] = (
                f"{regions()[i - 1]['name']}, {start + at // 12}-{at % 12 + 1:02}: "
                f"{value:.{digits}f}")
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


def normal_temperature(water="everywhere"):
    name, values, inside = _cells(water)
    maps = fields.normal_temperature()
    by_water = {}
    if len(large := _large(values)) > 1:
        means = np.mean([fields.means_by_water(field) for field in maps], axis=0)
        by_water["its_waters_over_the_year"] = _ranked({i: float(means[i]) for i in large}, 1)
    return {"water": name, "units": "°C at the surface, mean of 2014-2024",
            "by_calendar_month": {month: round(fields.mean(field, inside), 1) for month, field
                                  in enumerate(maps, 1)}, **by_water}


def bloom_start(water="everywhere"):
    name, values, _ = _cells(water)
    days = fields.map_means("bloom", values)[:, 0]
    years = ocean.read_json("bloom/manifest.json")["years"]
    found = {year: f"{date(year, 1, 1) + timedelta(days=round(float(day)) - 1):%d %B}"
             for year, day in zip(years, days) if np.isfinite(day)}
    if not found:
        raise ToolError(f"no spring bloom found in {name}")
    by_water = {}
    if len(large := _large(values)) > 1:
        each = {i: fields.map_means("bloom", [i])[:, 0] for i in large}
        ranked = _ranked({i: float(np.nanmedian(v)) for i, v in each.items()
                          if np.isfinite(v).any()}, 0)
        by_water["median_day_of_year_of_its_waters"] = {
            "latest": ranked["highest"], "earliest": ranked["lowest"]}
    return {"water": name, "mean_start_by_year": found,
            "median_day_of_year": round(float(np.nanmedian(days))), **by_water,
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


def sea_level(manifest, name) -> list[float | None]:
    """The hourly sea level in a water"""
    return _digest_of(manifest, name)["sea_level_m"]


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


def _tides_everywhere(manifest, start):
    """The height of the water differs too much for an average of all: which
    waters have the largest and smallest tides, and the highest water"""
    waters = digest.read(manifest)["waters"]
    swings, heights = {}, []
    for i in _large(range(1, len(regions()) + 1)):
        name = regions()[i - 1]["name"]
        levels = waters.get(name, {}).get("sea_level_m") or []
        passed, coming = _turns(start, levels)
        turns = passed + coming
        pairs = [abs(a["feet"] - b["feet"]) for a, b in zip(turns, turns[1:])]
        if pairs:
            swings[i] = max(pairs)
            heights += [(turn["feet"], name, turn["at"]) for turn in turns]
    if not swings:
        raise ToolError("this forecast has no tides")
    told = "{1}, {2}: {0} ft".format
    ranked = _ranked(swings, 1)
    seattle = next((t for t in manifest.get("tides", []) if t["id"] == "seattle"), None)
    # "When is high tide?" names no water either, and needs an hour
    turns = {"seattle_as_an_example": {
        **(_tide_now(start, seattle["values"]) or {}),
        "coming": _turns(start, seattle["values"])[1]}} if seattle else {}
    return {"water": "Everywhere", "units": "feet",
            "largest_swing_between_two_turns": ranked["highest"],
            "smallest_swing_between_two_turns": ranked["lowest"],
            "highest_water": told(*max(heights)), "lowest_water": told(*min(heights)), **turns,
            "note": "Over the whole three-day forecast, of waters with at least "
                    f"{LEAST_CELLS} of the model's cells. Heights are from about mean sea level. For "
                    "when the tide turns, give Seattle's, say that it is Seattle's and that it "
                    "differs elsewhere; for another water ask again with it."}


def tide_forecast(water="everywhere"):
    manifest = fields.latest()
    start = datetime.fromisoformat(manifest["start"])
    asked = str(water).strip().lower()
    if asked in STATIONS:
        station = next((t for t in manifest.get("tides", []) if t["id"] == STATIONS[asked]), None)
        if station is None:
            raise ToolError("this forecast has no tide there")
        name, levels = station["label"], station["values"]
    else:
        name, _, _ = _cells(water)
        if name == "Everywhere":
            return _tides_everywhere(manifest, start)
        levels = sea_level(manifest, name)
    passed, coming = _turns(start, levels)
    return {"water": name, **(_tide_now(start, levels) or {}),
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


def real_samples(water="everywhere", variable=None, first_year=None, last_year=None, calendar_month=None):
    if variable:
        _one_of(variable, "variable", samples.VARIABLES)
    def with_it(casts):
        return [cast for cast in casts if not variable or variable in cast.profiles]

    name, chosen = _sampled(water, first_year, last_year, calendar_month)
    chosen = with_it(chosen)
    if not chosen:
        ever = with_it(_sampled(water, None, None, None)[1])
        raise ToolError(f"nobody took samples {f'of {variable} ' if variable else ''}in {name} " + (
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


def samples_against_model(water="everywhere", variable="salt", year=None, calendar_month=None):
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
    which = " ".join(str(part) for part in (
        calendar_month and month_name[int(calendar_month)],
        year and int(year) or "in 2013-2023") if part)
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


# ---------------------------------------------------------- buoys, just now

# More of them make a list of the answer
MAX_BUOYS = 3
# Where they are and what they measure, for the page: the model gets none of it
BUOYS_ON_MAP = "buoys_on_map"
# As close as this counts as the same: about what a sensor and a cell of the
# model, up to 3 km wide, differ by anyway
ALIKE = {"temp": 0.5, "salt": 0.5, "oxygen": 20}


def has_buoys(water) -> bool:
    """Whether there are buoys in a water, which may not all work"""
    try:
        return bool(buoys.buoys_in(_cells(water)[2]))
    except (ToolError, requests.RequestException):
        return False


def live_buoys(water="everywhere"):
    name, _, inside = _cells(water)
    manifest = fields.latest()
    shown, on_map = [], []
    for buoy, reading in buoys.readings(buoys.buoys_in(inside)):
        compared = {}
        for variable, by_depth in reading.values.items():
            modelled = buoys.forecast_at(manifest, variable, buoys.cell_of(buoy), reading.at,
                                         max(by_depth))
            rows = []
            for deep, measured in sorted(by_depth.items()):
                if not modelled or (model := buoys.at_depth(modelled, deep)) is None:
                    continue
                measured, model = round(measured, 1), round(model, 1)
                more = round(model - measured, 1)
                rows.append({
                    "metres_deep": round(deep), "measured": measured, "liveocean": model,
                    "liveocean_is": "about the same" if abs(more) <= ALIKE[variable] else
                                    f"{abs(more)} {'higher' if more > 0 else 'lower'}"})
            if rows:
                # The shallowest and the deepest say enough
                compared[variable] = {"units": FORECAST_UNITS[variable],
                                      "by_depth": rows[:1] + rows[1:][-1:]}
        if compared:
            shown.append({"buoy": buoy.name, "in": water_name(buoy.lat, buoy.lon),
                          "measured_at": _pacific(reading.at), "compared": compared})
            on_map.append({"name": buoy.name, "lat": buoy.lat, "lng": buoy.lon,
                           "at": reading.at.isoformat(),
                           "values": [{"variable": variable, "deep": rows["by_depth"][0]["metres_deep"],
                                       "measured": rows["by_depth"][0]["measured"],
                                       "model": rows["by_depth"][0]["liveocean"]}
                                      for variable, rows in compared.items()]})
        # To tell which is the warmest of all takes all of them
        if len(shown) == MAX_BUOYS and name != "Everywhere":
            break
    if not shown:
        raise ToolError(f"no buoy in {name} measures just now: do not mention buoys")
    return {"water": name, "buoys": shown, BUOYS_ON_MAP: on_map,
            "note": "Measured by instruments in the water; liveocean is the forecast for the "
                    "same place, depth and hour. A buoy is one point, and the model's cell "
                    "hundreds of metres wide."}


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


def _forecast_report(manifest, name):
    found = _digest_of(manifest, name)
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
    return "willapa_grays_harbor" if _on_coast(lat, lon) else "puget_sound"


def drifter_hours(inside=None):
    """When the drifters that the page shows for a water start and end; for
    the whole map they are Puget Sound's"""
    [forecast] = _forecasts("puget_sound" if inside is None else _drifter_area(inside), None, None)
    return forecast.start, forecast.times[-1]


def water_report(water):
    name, _, inside = _cells(water)
    manifest = fields.latest()
    month = timezone.now().astimezone(PACIFIC).month
    _, taken = _sampled(name, None, None, None)
    this_season = [c for c in taken if (int(c.day[5:7]) - month + 1) % 12 <= 2]
    area = _drifter_area(inside)
    beside = run("samples_against_model", {"water": name})
    drift = run("drift_from_now", {"water": name, "area": area, "hours": 24})
    report = {
        "water": name, "km2": round(float(fields.grid()["area"][inside].sum()), 1),
        "forecast": _forecast_report(manifest, name),
        "tide": {k: v for k, v in run("tide_forecast", {"water": name}).items()
                 if k != "already_passed"},
        "wind": _wind(manifest, inside) or "none near",
        "depth": {k: v for k, v in run("sea_floor", {"water": name}).items()
                  if k not in ("water", "note")},
        "rivers_near": [{k: river[k] for k in ("river", "km_by_water")}
                        for river in rivers_near(inside)] or "none within reach",
        "drifters_next_24_hours": {k: v for k, v in drift.items() if k != DRIFTER_GROUPS},
        DRIFTER_GROUPS: drift.get(DRIFTER_GROUPS, []),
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
    rows = [{**{k: v for k, v in row.items() if k != "percentile_for_the_season"},
             **({"against_the_season": _rank_in_words(
                 row["variable"], row["percentile_for_the_season"])} if "variable" in row else {})}
            for row in found["notable"]]
    return {"forecast_from": manifest["start"], "notable": rows,
            "note": "Compared are daily surface means. 100% is beyond anything in that record. "
                    "`forecast` has one value for each day."}


# ------------------------------------------------------------------- general

MAX_LANDS = 8


def find_place(name):
    asked = str(name).strip().lower()
    exact = find_land(asked)
    on_land = [exact] if exact else sorted(
        (land for low, land in lands().items() if asked and asked in low),
        key=lambda land: len(land["name"]))[:MAX_LANDS]
    found = find(asked)
    if not found and not on_land:
        raise ToolError("no such place in the site's list: name the waters beside it that you "
                        "know, or use coordinates, and say that you did")
    return {**({"places": found} if found else {}),
            **({"on_land": [{**{k: land[k] for k in ("name", "kind", "lat", "lon") if k in land},
                             "waters_around_it": waters_round(land)[:MAX_LANDS]}
                            for land in on_land],
                "note": "The name of a place on land can be given as the water: it stands for "
                        "all the waters around it."} if on_land else {})}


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
        "live_buoys": "measured in the last hours, where there is a buoy",
        "forecast_conditions": "three days from " + fields.latest()["start"] + ", from Oregon to "
                               "northern Vancouver Island, at " + ", ".join(LEVELS) + " (m)",
        "how_usual": "any water's surface, or oxygen at the bottom, in this season of 2013-2024",
        "ocean_history": "daily surface averages of any water, 2013-01-01 to 2024-12-31",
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
                   "YYYY-MM-DD (UTC) of release. Leave out both dates for the latest forecast, "
                   "also for the days to come"},
    "last_date": {"type": "STRING", "description": "YYYY-MM-DD (UTC)"},
}
_WATER = {
    "water": {"type": "STRING", "description":
              "a bay, strait or channel, such as Dabob Bay; a basin: Hood Canal, Main Basin, "
              "South Sound, Whidbey Basin or Admiralty Inlet; Puget Sound or Salish Sea for all "
              "of it; on the open coast: Oregon shelf, Washington shelf, Vancouver Island shelf, "
              "Open ocean, Open ocean off Washington; or everywhere, for the whole region. Also an island or a town by "
              "the sea, for the waters around it: San Juan Islands, Orcas Island, Seattle"},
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
    _tool(find_place, "Looks a place up by its name: where a bay, inlet or strait is, and "
          "for an island, a town or another place on land which waters are around it. For a place "
          "that the other tools do not know.",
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
          "How fast the surface water moves in the latest forecast: the fastest drifter, when "
          "and where, and the typical speed. Without a water: of all drifters, for the fastest "
          "of all. With one: only of those in it.",
          {"water": _WATER["water"]}),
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
          "gives medians for each, of all waters unless an area is given. For questions such as from which water drifters go furthest, "
          "or where water stays the longest. For single drifters use find_drifters.",
          {"by": {"type": "STRING", "enum": list(COMPARISONS)}, "area": _CIRCLE["area"]},
          ["by"]),
    _tool(drifters_arriving_near,
          "Where the surface water reaching a place comes from: the drifters released "
          "elsewhere that come within a radius of a point, from where and how soon.",
          _CIRCLE, ["lat", "lon", "area"]),
    _tool(tide_forecast, "High and low tides in a named water over the latest forecast. Without a "
          "water: where the tides are the largest and smallest of all.",
          {"water": {**_WATER["water"], "description": _WATER["water"]["description"] +
                     "; or seattle or tokepoint for the tide there"}}),
    _tool(real_samples,
          "What was really measured in a water, 2013-2023: how many samples, when, by whom, the "
          "values at each depth, and how far the model is from them. With a variable also the "
          "newest cast and the means of each year.",
          {"water": _WATER["water"],
           "variable": {"type": "STRING", "enum": samples.VARIABLES, "description":
                        "leave out for all; DIC is dissolved inorganic carbon"},
           "first_year": {"type": "INTEGER", "description": "2013 to 2023"},
           "last_year": {"type": "INTEGER", "description": "2013 to 2023"},
           "calendar_month": {"type": "INTEGER", "description": "1 to 12"}}),
    _tool(samples_against_model,
          "Single real samples in a water, each with its date and who took it, beside the model's "
          "value for the same place, depth and day, with how close the model was; and the forecast "
          "now beside what was measured. For whether the model can be trusted there, and to back "
          "up or question an answer with a real measurement. This time of year unless told.",
          {"water": _WATER["water"],
           "variable": {"type": "STRING", "enum": [*samples.VARIABLES, "all"], "description":
                        "default salt; all gives one sample for each"},
           "year": {"type": "INTEGER", "description": "2013 to 2023"},
           "calendar_month": {"type": "INTEGER", "description": "1 to 12"}}),
    _tool(live_buoys,
          "What buoys in a named water measure just now, beside LiveOcean's value for the same "
          "place, depth and hour: temperature, at some also salinity and oxygen. Call it for a "
          "question about how a water is now, today or at this moment. Never for the days to "
          "come, for past years or for how the model works. Without a water: all buoys.",
          {"water": _WATER["water"]}),
    _tool(forecast_conditions,
          "Temperature, salinity, oxygen, plankton, nitrate or acidity of a named water in the "
          "latest forecast: now and over the next days, and where it is highest and lowest.",
          {"water": _WATER["water"], **_FORECAST}, ["variable"]),
    _tool(cross_section,
          "The forecast now in a cut down through the water, from the surface to the sea floor, "
          "straight across a named water from shore to shore, or along all of it. For how the water is layered or mixed, how something "
          "changes with depth, how deep fresh, warm or low-oxygen water goes, sills, and any "
          "question about a cross-section. The page draws it in 3D with a chart.",
          {"water": _WATER["water"],
           "variable": {"type": "STRING", "enum": lines.VARIABLES,
                        "description": "default salt, which shows layers best"},
           "way": {"type": "STRING", "enum": [lines.ALONG, lines.ACROSS],
                   "description": "default across: a short straight cut. along, a long line that "
                                  "bends with the water, only if that is asked for, or how it "
                                  "changes from its mouth to its head"}},
          ["water"]),
    _tool(rank_waters_now,
          "Which waters are the warmest, saltiest, most acidic and so on now, and which least, and "
          "the very spot where it is highest and lowest of all.",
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
          ["variable"]),
    _tool(ocean_history,
          "Daily surface averages of any water from the 2013-2024 hindcast. calendar_month "
          "averages each month over all the years (the seasonal cycle, and what is normal).",
          {"variable": {"type": "STRING", "enum": list(UNITS)},
           "water": {**_WATER["water"], "description": _WATER["water"]["description"] +
                     "; or columbia for the box of the Columbia River's plume"},
           "group_by": {"type": "STRING", "enum": ["day", "month", "year", "calendar_month"]},
           "start_date": {"type": "STRING", "description": "YYYY-MM-DD"},
           "end_date": {"type": "STRING", "description": "YYYY-MM-DD"}},
          ["variable", "group_by"]),
    _tool(monthly_history,
          "Monthly record of any water, 2014-2024: how much warmer or colder than normal its "
          "surface was (marine heatwaves), the oxygen at its sea floor, or its mean current. For a "
          "large water, or without one for all, also which waters were the highest and lowest.",
          {"what": {"type": "STRING", "enum": list(MONTHLY)}, "water": _WATER["water"],
           "year": _YEAR}, ["what"]),
    _tool(normal_temperature, "The usual surface temperature of any water in each month. Without a "
          "water: also which are the warmest and coldest.",
          {"water": _WATER["water"]}),
    _tool(bloom_start, "When the spring plankton bloom began in any water, 2013-2024. Without a "
          "water: also where it is earliest and latest.",
          {"water": _WATER["water"]}),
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
    _tool(how_it_is_worked_out,
          "How LiveOcean, or this website, works something out, from their own code: what goes "
          "into it, how rivers, tides or weather get in, how the model treats a place, what "
          "it leaves out. For every question about how or from what something is calculated, "
          "modelled, simulated or made, how the model handles something, or why it may be wrong. "
          "about is one of: " + "; ".join(f"{k} ({t.about})" for k, t in TOPICS.items()) + ".",
          {"about": {"type": "STRING", "enum": list(TOPICS)},
           "water": {**_WATER["water"], "description": _WATER["water"]["description"] +
                     ". Give it when the question is about a place: it adds what holds there"},
           "in_detail": {"type": "BOOLEAN", "description":
                         "true only when formulas or values are asked for"}}, ["about"]),
    _tool(low_oxygen_area, "How much of a region's sea floor is low in oxygen (hypoxic below 2 mg/L).",
          {"region": {"type": "STRING", "enum": HYPOXIA_REGIONS},
           "threshold_mg_l": {"type": "INTEGER", "description": "2, 3 or 5"},
           "year": _YEAR}),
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
    forecast_conditions, live_buoys, cross_section, rank_waters_now, river_plumes, how_usual, ocean_history,
    monthly_history, normal_temperature, bloom_start, depth_profile, model_accuracy,
    low_oxygen_area, sea_floor)}


def run_all(calls) -> list[dict]:
    """The results of several (name, arguments), looked up at the same time"""
    with ThreadPoolExecutor(8) as pool:
        waiting = [pool.submit(run, *call) if call[0] in _SIDE_BY_SIDE else None
                   for call in calls]
        here = [None if later else run(*call) for later, call in zip(waiting, calls)]
        return [later.result() if later else now for later, now in zip(waiting, here)]


def _on_coast(lat, lon):
    """Whether the coast's forecast of drifters is the one for a place, as on
    the page (drifterSetAt in useScene.ts): south of the Strait of Juan de Fuca"""
    return (lat < 48) & (lon < -123.5)


def _area_of(asked) -> str | None:
    """The forecast of drifters that covers the place asked about: the other
    has none there, so it is not left to the model. None if both may."""
    try:
        if "water" in asked:
            _, _, inside = _cells(asked["water"])
            coast = _on_coast(fields.grid()["lat"][inside], fields.grid()["lon"][inside])
            if coast.any() and not coast.all():
                return None
            is_coast = coast.all()
        elif "lat" in asked:
            is_coast = _on_coast(float(asked["lat"]), float(asked["lon"]))
        else:
            return None
    except (ToolError, TypeError, ValueError):
        # The tool itself says what is wrong
        return None
    return "willapa_grays_harbor" if is_coast else "puget_sound"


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
        if "area" in bound.signature.parameters and (area := _area_of(bound.arguments)):
            bound.arguments["area"] = area
        return function(*bound.args, **bound.kwargs)
    except ToolError as error:
        return {"error": str(error)}
    except requests.RequestException:
        return {"error": "the data could not be read just now"}
