"""How the numbers on the pages are worked out: the notes that were made from
the model's code (world/model_notes.py), and what they mean for one water."""

import numpy as np

from world.model_topics import TOPICS
from world.models import ModelNote

from . import fields
from .plumes import rivers_near

# Of a water's area, to say that a rule holds in it, or does not
MOST, HARDLY = 0.98, 0.02

NO_CELLS = ("None of the cells of the model's sea is in this water: it is too small or narrow for "
            "the grid, or left out of it. The model has no values of its own for it, only for the "
            "larger water around it.")


def _share(boxes, inside) -> float:
    """How much of a water's area is in any of the boxes"""
    g = fields.grid()
    lat, lon, area = (g[key][inside] for key in ("lat", "lon", "area"))
    within = np.zeros(lat.size, bool)
    for box in boxes:
        within |= ((lat > box["south"]) & (lat < box["north"])
                   & (lon > box["west"]) & (lon < box["east"]))
    return float(area[within].sum() / area.sum())


def _rule_in(place, inside) -> dict:
    """What a rule that differs by area says for a water"""
    share = _share(place["boxes"], inside)
    where = "inside" if share > MOST else "elsewhere" if share < HARDLY else None
    if where:
        return {"what": place["what"],
                **{version: place[version][where] for version in ("forecast", "record")}}
    return {"what": place["what"], "part_of_this_water": f"{share:.0%}",
            "in_that_part": {v: place[v]["inside"] for v in ("forecast", "record")},
            "in_the_rest": {v: place[v]["elsewhere"] for v in ("forecast", "record")}}


def cells_of(inside) -> dict:
    """How finely the model sees a water"""
    g = fields.grid()
    lat, lon = g["axes"]
    north_south = np.gradient(lat)[g["row"][inside]] * 111_200
    east_west = (np.gradient(lon)[g["col"][inside]] * 111_200
                 * np.cos(np.radians(g["lat"][inside])))
    sizes = np.sqrt(north_south * east_west)
    count = int(np.count_nonzero(inside))
    return {"cells": count,
            "metres_across_a_cell": f"{sizes.min():.0f} to {sizes.max():.0f}",
            **({"note": "Only a few cells: the model sees little of what goes on within it."}
               if count < 20 else {})}


def explain(about, water_name=None, inside=None, in_detail=False) -> dict | None:
    """The note on a topic, or None if it has not been written"""
    note = ModelNote.objects.filter(topic=about).first()
    if note is None:
        return None
    result = {"about": TOPICS[about].about, "in_short": note.summary,
              "what_goes_into_it": note.ingredients, "explained": note.text,
              "forecast_and_2013_2024_record_differ": note.versions or "not in this",
              "leaves_out": note.limits}
    if in_detail:
        result["details"] = note.details
    if inside is not None and not inside.any():
        result["in_this_water"] = {"water": water_name, "cells": 0, "note": NO_CELLS}
    elif inside is not None:
        result["in_this_water"] = {
            "water": water_name, **cells_of(inside),
            "rivers_nearby": [river["river"] for river in rivers_near(inside)],
            "rules_that_depend_on_the_place": [
                _rule_in(place, inside) for place in note.places] or "none in this"}
    else:
        result["differs_by_place"] = [
            {key: place[key] for key in ("what", "forecast", "record")} for place in note.places]
    result["sources"] = [{"title": source["says"], "url": source["url"]}
                         for source in note.sources]
    return result
