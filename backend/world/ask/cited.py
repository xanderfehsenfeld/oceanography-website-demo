"""What the tools found, by an id for each thing that the map can show.

The model sees the id beside the values, {"bottom [v5]": [30.87, 30.84, 30.83]},
and marks a phrase with it: [much saltier below](show: v5). So the variable, the
depth and the water of a mark are those of the values, and nothing has to be
read from how the answer is worded. The numbers in it say whether the id is the
right one."""

import re
from dataclasses import dataclass, field

from . import lines
from .waters import UnknownWater, numbers_of

ID = re.compile(r"\s*(v\d+)\b(.*)", re.DOTALL)
TIME = re.compile(r"\d{4}-\d\d-\d\dT.*", re.DOTALL)
# Whole numbers are too often something else: a day, a percentage
DECIMAL = re.compile(r"(?<![\d.])\d+\.\d+(?!\.?\d)")
ONE_DRIFTER = re.compile(r"\bdrifter\b", re.IGNORECASE)
SHOWS_MARK = re.compile(r"\(show: (.*)\)$")
# The key of an id in a tool's result that has one for all of it
SHOW = "show"
# The tools that tell of past years, or give no values: none of the forecast
OF_THE_RECORD = {"ocean_history", "monthly_history", "normal_temperature", "bloom_start",
                 "depth_profile", "low_oxygen_area", "model_accuracy", "real_samples",
                 "find_place", "list_data"}


@dataclass
class View:
    """Something that the map can show, and the values that were given for it"""
    layer: str
    level: str
    water: str
    # Its hours, or nothing for those of the question
    when: str = ""
    values: list[float] = field(default_factory=list)

    @property
    def mark(self) -> str:
        layer = f"{self.layer}@{self.level}" if self.level else self.layer
        return f"{layer}; {self.water}; {self.when}"

    def has(self, number: str) -> bool:
        """Whether a number, as written, is one of its values, perhaps rounded"""
        half = 0.5 * 10 ** -len(number.partition(".")[2])
        return any(abs(value - float(number)) <= half + 1e-9 for value in self.values)


def _floats(values) -> list[float]:
    return [float(v) for v in values if isinstance(v, int | float)]


class Cited:
    """The ids of one answer, over all that is looked up for it"""

    def __init__(self):
        self.views: dict[str, View] = {}
        # The waters that each river's plume lies in
        self.plumes: dict[str, str] = {}
        # Where the drifters of a water are at some hour (tools.DRIFTER_GROUPS)
        self.drifters: list[dict] = []
        # The tools that found something
        self.tools: set[str] = set()

    @property
    def is_of_the_record(self) -> bool:
        """Whether no value that was looked up is the forecast's"""
        return bool(self.tools) and self.tools <= OF_THE_RECORD

    # ------------------------------------------------------- giving out ids

    def _id(self, layer, water, level="", values=(), when="") -> str | None:
        """None for a water that the map does not have"""
        if layer not in ("drifter", "sample", "section"):
            try:
                for name in water.split(" + "):
                    numbers_of(name)
            except UnknownWater:
                return None
        for known, view in self.views.items():
            if (view.layer, view.level, view.water, view.when) == (layer, level, water, when):
                view.values += _floats(values)
                return known
        new = f"v{len(self.views) + 1}"
        self.views[new] = View(layer, level, water, when, _floats(values))
        return new

    def _shown(self, result, *what, **more) -> dict:
        """A result with the id for all of it"""
        found = self._id(*what, **more)
        return {SHOW: found, **result} if found else result

    def _labelled(self, label, *what, **more) -> str:
        found = self._id(*what, **more)
        return f"{label} [{found}]" if found else label

    def tag(self, name, arguments, result) -> dict:
        """A tool's result as the model gets it, with ids. The result itself
        stays as it is"""
        from .tools import DRIFTER_GROUPS
        if "error" in result:
            return result
        self.tools.add(name)
        self.drifters += result.get(DRIFTER_GROUPS, [])
        result = {key: value for key, value in result.items() if key != DRIFTER_GROUPS}
        result = self._marks(result)
        add = getattr(self, f"_{name}", None)
        return add(result, arguments or {}) if add else result

    def _marks(self, found):
        """What the tools themselves give a mark for"""
        if isinstance(found, list):
            return [self._marks(one) for one in found]
        if not isinstance(found, dict):
            return found
        rest = {key: self._marks(value) for key, value in found.items() if key != "mark"}
        if not (mark := SHOWS_MARK.match(str(found.get("mark", "")))):
            return rest
        layer, _, water = (part.strip() for part in mark[1].partition(";"))
        layer, _, level = layer.partition("@")
        return self._shown(rest, layer, water, level)

    def _water_report(self, result, _):
        water = result["water"]
        forecast = dict(result["forecast"])
        forecast["daily_means_by_level"] = {
            variable: {level if level == "units" else self._labelled(
                level, variable, water, level, values): values
                       for level, values in levels.items()}
            for variable, levels in forecast["daily_means_by_level"].items()}
        for variable, ends in forecast["first_day_surface_extremes_as_value_lat_lon"].items():
            self._id(variable, water, "surface", [end[0] for end in ends.values() if end])
        plumes = "river_plumes_percent_of_it_covered_each_day"
        if isinstance(forecast.get(plumes), dict):
            forecast[self._labelled(plumes, "plumes", water)] = forecast.pop(plumes)
        return {**result, "forecast": forecast,
                "tide": self._shown(result["tide"], "tide", water),
                "depth": self._shown(result["depth"], "depth", water),
                "drifters_next_24_hours": result["drifters_next_24_hours"]
                if "error" in result["drifters_next_24_hours"] else
                self._shown(result["drifters_next_24_hours"], "drifters", water)}

    def _forecast_conditions(self, result, asked):
        ends = [result[key]["value"] for key in (
            "highest_now", "lowest_now", "highest_at_those_times", "lowest_at_those_times")
            if key in result]
        return self._field(result, asked["variable"], result["water"],
                           str(asked.get("level") or "surface"),
                           [*result["average"].values(), *ends])

    def _field(self, result, variable, water, level, values):
        """The height of the water is the tide's map, which has no levels"""
        if variable == "zeta":
            return self._shown(result, "tide", water)
        return self._shown(result, variable, water, level=level, values=values)

    def _live_buoys(self, result, _):
        """The model's values can be shown, and stand on the map at one of the
        forecast's depths"""
        def level(deep):
            return min(("surface", "10", "30", "100"),
                       key=lambda level: abs((0 if level == "surface" else int(level)) - deep))

        def shown(variable, water, row):
            return self._shown(row, variable, water, level=level(row["metres_deep"]),
                               values=[row["liveocean"]])

        return {**result, "buoys": [{**buoy, "compared": {
            variable: {**found, "by_depth": [shown(variable, result["water"], row)
                                             for row in found["by_depth"]]}
            for variable, found in buoy["compared"].items()}} for buoy in result["buoys"]]}

    def _cross_section(self, result, asked):
        """By its line, which is not the name of a water"""
        rest = {key: value for key, value in result.items() if key != "line_id"}
        values = [value for stretch in result["from_start_to_end"]
                  for value in (*stretch["by_metres_deep"].values(), stretch["at_the_sea_floor"])]
        return self._shown(rest, "section", result["line_id"],
                           level=str(asked.get("variable") or "salt"),
                           values=[*values, result["highest"]["value"], result["lowest"]["value"]])

    def _rank_waters_now(self, result, asked):
        variable, level = asked["variable"], result["level"]

        def row(text):
            water, _, value = text.rpartition(": ")
            what = (("tide", water) if variable == "zeta" else
                    (variable, water, level, [float(value)]))
            return f"{self._labelled(water, *what)}: {value}"

        ranked = {key: [row(text) for text in result[key]] for key in ("highest", "lowest")}
        spots = {key: self._field(result[key], variable, result[key]["in"], level,
                                  [result[key]["value"]])
                 for key in ("highest_spot", "lowest_spot")}
        return self._field(result | ranked | spots, variable, result["within"], level, ())

    def _notable_now(self, result, _):
        return {**result, "notable": [
            self._shown(row, row["variable"], row["water"], level="surface",
                        values=row.get("forecast") or ())
            if "variable" in row else
            self._shown(row, "oxygen", row["water"], level="bottom") if "water" in row else row
            for row in result["notable"]]}

    def _how_usual(self, result, asked):
        if "forecast_each_day" not in result:
            return result
        variable, level = asked["variable"], "surface"
        if variable == "bottom_oxygen":
            variable, level = "oxygen", "bottom"
        label = self._labelled("forecast_each_day", variable, result["water"], level,
                               result["forecast_each_day"])
        return {label if key == "forecast_each_day" else key: value
                for key, value in result.items()}

    def _river_plumes(self, result, _):
        for row in result["plumes"]:
            self.plumes[row["river"].lower()] = " + ".join(row["mostly_in"])
        rows = [self._shown(row, "plumes", " + ".join(row["mostly_in"])) for row in result["plumes"]]
        result = {**result, "plumes": rows}
        if "water" not in result:
            return result
        salt = self._id("salt", result["water"], "surface", [
            result["typical_salinity"], result["freshest"]["value"], result["saltiest"]["value"]])
        return {**self._shown(result, "plumes", result["water"]), "show_its_salinity": salt}

    def _tide_forecast(self, result, asked):
        for key in ("largest_swing_between_two_turns", "smallest_swing_between_two_turns"):
            if key in result:
                result = {**result, key: [
                    f"{self._labelled(water, 'tide', water)}: {value}"
                    for water, _, value in (row.rpartition(": ") for row in result[key])]}
        # A station has a name of its own, which is no water's
        return self._shown(result, "tide", str(asked.get("water") or result["water"]))

    def _how_it_is_worked_out(self, result, _):
        """The grid, beside how large its cells are in a water"""
        if not (here := result.get("in_this_water")):
            return result
        size = "metres_across_a_cell" if "metres_across_a_cell" in here else "cells"
        return {**result, "in_this_water": {
            self._labelled(key, "grid", here["water"]) if key == size else key: value
            for key, value in here.items()}}

    def _sea_floor(self, result, _):
        def row(text):
            water, _, deep = text.partition(": ")
            return f"{self._labelled(water, 'depth', water)}: {deep}"

        return result | ({"deepest_waters": [row(text) for text in result["deepest_waters"]]}
                         if "deepest_waters" in result else {})

    def _drifters_released_in(self, result, _):
        return self._shown(result, "drifters", result["water"])

    _drift_from_now = _drifters_released_in

    def _water_speed(self, result, _):
        from .tools import MARK
        _, water, when = (*result[MARK].split(";"), "")[:3]
        rest = {key: value for key, value in result.items() if key != MARK}
        for key in ("fastest_still_to_come", "fastest_of_whole_forecast"):
            if row := rest.get(key):
                # The very drifter, around that hour. Its hour is not one of the
                # mark's, which give way to those that the answer speaks of
                speeds = {k: v for k, v in row.items() if k not in ("id", "hour")}
                rest[key] = self._shown(speeds, "drifter", row["id"], row["hour"],
                                        (row["mph"], row["knots"], row["cm_per_s"]))
        return self._shown(rest, "drifters", water.strip(), when=when.strip())

    def _drifters_released_near(self, result, _):
        return self._shown(result, "drifters", result["in"])

    def _drifters_arriving_in(self, result, _):
        return self._shown(result, "arriving", result["water"])

    def _real_samples(self, result, _):
        return self._shown(result, "samples", result["water"])

    def _find_drifters(self, result, _):
        return {key: [self._shown({k: v for k, v in row.items() if k != "id"}, "drifter", row["id"])
                      for row in value] if isinstance(value, list) else value
                for key, value in result.items()}

    def _samples_against_model(self, result, _):
        if "variable" not in result:
            # Of every variable, each with a mark of its own
            return result

        def shown(row, number):
            rest = {k: v for k, v in row.items() if k not in ("id", "id_of_the_example")}
            return self._shown(rest, "sample", str(number), result["variable"])

        if "nearest_in_time" in result:
            near = result["nearest_in_time"]
            return result | {"nearest_in_time": shown(near, near["id"])}
        result = result | {"samples": [shown(row, row["id"]) for row in result["samples"]]}
        return shown(result, result["id_of_the_example"])

    # ------------------------------------------------------- reading them

    def _one_drifter(self, layer, phrase) -> View | None:
        """The drifter whose speed a phrase gives, "a drifter reaches 7.9 mph",
        where all those of a water are marked"""
        if layer != "drifters" or not ONE_DRIFTER.search(phrase):
            return None
        found = [view for number in DECIMAL.findall(phrase)
                 for view in self.of_number(number, "drifter")]
        return found[0] if found else None

    def mark(self, asked, phrase="") -> str | None:
        """The mark that an id stands for; None if `asked` has no id, or one
        that was never given. Where the numbers of the phrase are those of one
        other view of the same variable, that is the one"""
        if not (found := ID.match(asked)) or found[1] not in self.views:
            return None
        view = self.views[found[1]]
        numbers = DECIMAL.findall(phrase)
        if numbers and view.values and not any(map(view.has, numbers)):
            others = [other for other in self.views.values()
                      if other.layer == view.layer and any(map(other.has, numbers))]
            if len(others) == 1:
                [view] = others
        view = self._one_drifter(view.layer, phrase) or view
        when = TIME.search(found[2])
        return view.mark + (when[0] if when and not view.when else "")

    def in_words(self, asked, phrase) -> str:
        """A mark in words, with what is known of it: a river stands for the
        waters that its plume is in, and a value for its depth"""
        layer, _, rest = asked.partition(";")
        water, _, when = rest.partition(";")
        layer, water = layer.strip(), water.strip()
        if one := self._one_drifter(layer.lower(), phrase):
            return one.mark
        if layer.lower() == "plumes" and (waters := self.plumes.get(water.lower())):
            return f"{layer}; {waters};{when}"
        if layer.lower().startswith("section"):
            # The line that was looked up for that water, not another of it
            for view in self.views.values():
                if view.layer == "section" and water.lower() in (
                        name.lower() for name in lines.by_id(view.water).waters):
                    return f"{layer}; {view.water};{when}"
        if "@" not in layer:
            for number in DECIMAL.findall(phrase):
                levels = {view.level for view in self.of_number(number, layer)
                          if view.water.lower() == water.lower()}
                if len(levels) == 1:
                    return f"{layer}@{levels.pop()};{rest}"
        return asked

    def of_number(self, number, layer) -> list[View]:
        """Those of a variable that a number in an answer is a value of"""
        return [view for view in self.views.values() if view.layer == layer and view.has(number)]
