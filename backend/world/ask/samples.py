"""Water that was really sampled: the bottle casts of 2013-2023 that LiveOcean
is tested against, each with the model's value at the same place, depth and
time. The file is written by `pnpm run samples:build`."""

import gzip
import json
from collections import Counter
from datetime import date
from functools import cache
from statistics import mean
from typing import NamedTuple

from .regions import DATA, region_at

FILE = DATA / "samples.json.gz"
# As the assistant names them, in the file's order
VARIABLES = ["temp", "salt", "oxygen", "NO3", "DIC", "alkalinity"]
UNITS = {"temp": "°C", "salt": "g/kg (nearly the same number as psu)",
         "oxygen": "mmol O2/m³ (below about 60 is hypoxic)",
         "NO3": "mmol N/m³ (nitrate)", "DIC": "mmol C/m³ (dissolved inorganic carbon)",
         "alkalinity": "mmol/m³"}
# Metres, from and to
BANDS = {"0-5 m": (0, 5), "5-20 m": (5, 20), "20-60 m": (20, 60), "below 60 m": (60, 1e9)}


# How far the model is from a cast, on average over its bottles, to be called
# close, or still not far off: what half and three quarters of all casts keep
# within (`test_words_fit_the_record`)
CLOSE = {"temp": (0.55, 0.85), "salt": (0.5, 0.8), "oxygen": (23, 38), "NO3": (5, 8.5),
         "DIC": (56, 90), "alkalinity": (25, 37)}


class Cast(NamedTuple):
    """One lowering of the bottles"""
    number: int  # its place in the file, which is its id
    lat: float
    lon: float
    day: str  # YYYY-MM-DD, UTC
    source: str
    station: str | None
    region: dict | None
    # by variable: (depths, measured, modelled), shallowest first
    profiles: dict


@cache
def casts() -> list[Cast]:
    """Every cast, oldest first"""
    data = json.loads(gzip.decompress(FILE.read_bytes()))
    return sorted((
        Cast(number, lat, lon, day, data["sources"][source], station, region_at(lat, lon),
             {name: profile for name, profile in zip(VARIABLES, profiles) if profile})
        for number, (lat, lon, day, source, station, profiles) in enumerate(data["casts"])),
        key=lambda cast: cast.day)


def casts_in(is_in, first_year=None, last_year=None, month=None) -> list[Cast]:
    return [cast for cast in casts()
            if is_in(cast.region)
            and (first_year is None or int(cast.day[:4]) >= first_year)
            and (last_year is None or int(cast.day[:4]) <= last_year)
            and (month is None or int(cast.day[5:7]) == month)]


def by_depth(chosen, variable) -> dict:
    """What was measured in each band of depths, and the model's mean there.
    Each cast counts once in a band, however many bottles it has there."""
    found = {}
    for band, (top, bottom) in BANDS.items():
        measured, modelled, values = [], [], []
        for cast in chosen:
            depths, real, model = cast.profiles.get(variable, ((), (), ()))
            inside = [i for i, z in enumerate(depths) if top <= z < bottom]
            if not inside:
                continue
            here = [real[i] for i in inside]
            values += [(value, cast) for value in here]
            measured.append(mean(here))
            # The model's mean over the same bottles only
            if all(model[i] is not None for i in inside):
                modelled.append((mean(model[i] for i in inside), measured[-1]))
        if values:
            ends = [(word, pick(values, key=lambda row: row[0]))
                    for word, pick in (("lowest", min), ("highest", max))]
            regions = {cast.region["name"] for _, cast in values if cast.region}
            found[band] = {
                "casts": len(measured), "measured_mean": round(mean(measured), 2),
                **{word: value for word, (value, _) in ends},
                **({f"{word}_was_in": f"{cast.region['name'] if cast.region else 'open water'}, "
                                      f"{cast.day}" for word, (_, cast) in ends}
                   if len(regions) > 1 else {}),
                **({"model_minus_measured": round(mean(m - r for m, r in modelled), 2)}
                   if modelled else {})}
    return found


def summary(chosen) -> dict:
    """How many casts, when and by whom"""
    return {
        "casts": len(chosen), "first": chosen[0].day, "last": chosen[-1].day,
        "by_year": dict(Counter(cast.day[:4] for cast in chosen)),
        "measured_by": [name for name, _ in Counter(c.source for c in chosen).most_common()],
    }


def newest(chosen, variable) -> dict | None:
    """The last cast with a variable, bottle by bottle"""
    for cast in reversed(chosen):
        if variable in cast.profiles:
            depths, real, model = cast.profiles[variable]
            step = max(1, -(-len(depths) // 8))
            return {"date": cast.day, "station": cast.station, "measured_by": cast.source,
                    "lat": cast.lat, "lon": cast.lon,
                    "bottles": [{"metres_deep": z, "measured": r, "model": m} for z, r, m in
                                list(zip(depths, real, model))[::step]]}
    return None


def cast_by_number(number) -> Cast | None:
    return next((cast for cast in casts() if cast.number == number), None)


def depths_of(cast) -> list[float]:
    """Where a cast's bottles were closed, metres, shallowest first"""
    return sorted({z for depths, *_ in cast.profiles.values() for z in depths})


def off_by(cast, variable) -> float | None:
    """How far the model is from what a cast measured, up or down, on average"""
    _, real, model = cast.profiles.get(variable, ((), (), ()))
    apart = [abs(m - r) for r, m in zip(real, model) if m is not None]
    return mean(apart) if apart else None


def in_words(variable, off) -> str:
    close, fair = CLOSE[variable]
    return "close" if off <= close else "somewhat off" if off <= fair else "far off"


def against_model(cast, variable) -> dict:
    """One cast beside the model's values for the same place, depth and day"""
    depths, real, model = cast.profiles[variable]
    pairs = [(z, r, m) for z, r, m in zip(depths, real, model) if m is not None]
    off = off_by(cast, variable)
    row = "{0} m deep: measured {1}, model {2}".format
    return {"id": cast.number, "taken": f"{date.fromisoformat(cast.day):%-d %B %Y}",
            "station": cast.station, "measured_by": cast.source,
            "model_was": in_words(variable, off), "off_by_on_average": round(off, 2),
            "bottles": [row(*pairs[i]) for i in sorted({0, len(pairs) // 2, len(pairs) - 1})]}
