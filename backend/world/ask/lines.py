"""The lines that cross-sections of the forecast are cut along. None depends on
the model making up coordinates, and on the page the reader can move them.

Most are short and straight, from shore to shore: worked out for any water, at
its deepest point, the way the shores are closest. The rest are placed by hand:
across the wide waters and the open coast, and along the large waters, for who
asks for that.

Those along a water follow its deepest channel on the ocean model's own sea
floor, traced once and thinned out to
at most eight points, as many as the page can hold. Every line begins at its western
end, so that the page sees it with north away from the reader."""

import re
from dataclasses import dataclass, replace
from functools import cache

import numpy as np

from . import fields
from .ocean import decode_table
from .regions import regions

ALONG, ACROSS = "along", "across"
VARIABLES = ["temp", "salt", "oxygen", "phytoplankton", "NO3", "PH", "ARAG"]
# Stations are this far apart, km: about the width of a cell in the Sound
STATION_KM = 0.5
MAX_STATIONS = 240
# A line that is cut for another water shows this one too if it has so much
# of itself in it, km
LEAST_KM = 1.5
# A short line has at least so many stations, however close together
LEAST_STATIONS = 20
# A line that is worked out goes through so many cells, or there is too little
# to see, and is no longer than this from shore to shore
LEAST_CELLS = 4
MAX_ACROSS_KM = 60
KM_PER_LAT = 110.54
KM_PER_LON = 111.32


@dataclass(frozen=True)
class Line:
    id: str
    way: str
    # What it is a good line for, the first its main water
    waters: tuple[str, ...]
    # What its ends are called
    ends: tuple[str, str]
    points: tuple[tuple[float, float], ...]

    @property
    def label(self) -> str:
        return f"{self.waters[0]}, from {self.ends[0]} to {self.ends[1]}"


LINES = [
    Line("juan-de-fuca-along", ALONG, ("Strait of Juan de Fuca", "Salish Sea"),
         ("Cape Flattery", "Admiralty Inlet"),
         ((48.488, -124.751), (48.461, -124.694), (48.425, -124.468), (48.295, -124.142),
          (48.245, -122.992), (48.2, -122.857))),
    Line("juan-de-fuca-across", ACROSS, ("Strait of Juan de Fuca",), ("Port Angeles", "Victoria"),
         ((48.145, -123.42), (48.4, -123.4))),
    Line("puget-sound-along", ALONG,
         ("Puget Sound", "Admiralty Inlet", "Main Basin", "Central Puget Sound", "East Passage",
          "Seattle"),
         ("Port Townsend", "Tacoma"),
         ((48.169, -122.769), (48.115, -122.657), (47.965, -122.593), (47.925, -122.5),
          (47.757, -122.428), (47.652, -122.471), (47.354, -122.358), (47.318, -122.527))),
    Line("puget-sound-across", ACROSS, ("Central Puget Sound", "Puget Sound", "Main Basin",
                                       "Elliott Bay", "Seattle"),
         ("Bainbridge Island", "Seattle"), ((47.61, -122.5), (47.603, -122.345))),
    Line("south-sound-along", ALONG, ("South Sound", "Tacoma Narrows", "Nisqually Reach",
                                      "Dana Passage", "Budd Inlet"),
         ("Olympia", "Tacoma Narrows"),
         ((47.102, -122.911), (47.143, -122.911), (47.188, -122.823), (47.12, -122.698),
          (47.207, -122.59), (47.228, -122.585), (47.281, -122.539), (47.318, -122.54))),
    Line("hood-canal-along", ALONG, ("Hood Canal", "Inner Hood Canal", "Dabob Bay"),
         ("Lynch Cove", "the canal's mouth"),
         ((47.422, -122.884), (47.352, -123.045), (47.382, -123.141), (47.622, -122.95),
          (47.689, -122.773), (47.782, -122.734), (47.875, -122.603), (47.93, -122.621))),
    Line("whidbey-along", ALONG, ("Whidbey Basin", "Saratoga Passage", "Possession Sound",
                                  "Skagit Bay"),
         ("Skagit Bay", "Possession Sound"),
         ((48.34, -122.54), (48.314, -122.503), (48.289, -122.503), (48.247, -122.553),
          (48.14, -122.549), (48.062, -122.397), (47.984, -122.32), (47.899, -122.352))),
    Line("georgia-along", ALONG, ("Strait of Georgia",), ("Texada Island", "Boundary Pass"),
         ((49.84, -124.902), (49.57, -124.4), (49.52, -124.209), (49.342, -123.84),
          (48.844, -123.167), (48.799, -122.998))),
    Line("georgia-across", ACROSS, ("Strait of Georgia",), ("Nanaimo", "the Fraser's mouth"),
         ((49.19, -123.82), (49.1, -123.27))),
    Line("haro-strait-along", ALONG, ("Haro Strait", "Boundary Pass", "San Juan Islands"),
         ("the Strait of Juan de Fuca", "the Strait of Georgia"),
         ((48.349, -123.2), (48.542, -123.194), (48.56, -123.214), (48.691, -123.234),
          (48.754, -123.113), (48.763, -123.052), (48.781, -123.018))),
    Line("rosario-strait-along", ALONG, ("Rosario Strait",),
         ("the Strait of Juan de Fuca", "Lummi Island"),
         ((48.349, -122.803), (48.403, -122.803), (48.434, -122.763), (48.596, -122.756),
          (48.632, -122.729), (48.722, -122.742))),
    Line("san-juan-channel-along", ALONG, ("San Juan Channel", "President Channel"),
         ("President Channel", "Cattle Pass"),
         ((48.659, -123.079), (48.645, -123.071), (48.586, -123.047), (48.535, -122.958),
          (48.473, -122.956), (48.442, -122.943), (48.421, -122.951))),
    Line("bellingham-bay-along", ALONG, ("Bellingham Bay",), ("Rosario Strait", "Bellingham"),
         ((48.601, -122.621), (48.615, -122.617), (48.638, -122.583), (48.731, -122.52))),
    Line("grays-harbor-along", ALONG, ("Grays Harbor",), ("the ocean", "Aberdeen"),
         ((46.912, -124.201), (46.935, -124.084), (46.935, -124.015), (46.962, -123.975),
          (46.958, -123.86))),
    Line("willapa-bay-along", ALONG, ("Willapa Bay",), ("the bay's mouth", "its southern end"),
         ((46.708, -124.077), (46.607, -123.981), (46.589, -123.97), (46.561, -123.97),
          (46.507, -124.005), (46.46, -124.006), (46.444, -123.997), (46.439, -123.981))),
    Line("washington-shelf-across", ACROSS,
         ("Washington shelf", "Open ocean off Washington", "Open Ocean"),
         ("the deep ocean", "the Washington coast"), ((47.0, -125.35), (47.0, -124.18))),
    Line("columbia-across", ACROSS, ("Washington and Oregon shelf", "Oregon shelf"),
         ("the deep ocean", "the Columbia's mouth"), ((46.24, -125.0), (46.24, -124.03))),
    Line("oregon-shelf-across", ACROSS, ("Oregon shelf", "Open ocean off Oregon"),
         ("the deep ocean", "Newport"), ((44.65, -125.1), (44.65, -124.08))),
    Line("vancouver-island-shelf-across", ACROSS,
         ("Vancouver Island shelf", "Open ocean off Vancouver Island"),
         ("the deep ocean", "Barkley Sound"), ((48.35, -126.3), (48.88, -125.4))),
]
BY_ID = {line.id: line for line in LINES}
# The id of a line that is worked out is where it is
ENDS = re.compile(r"(-?[\d.]+),(-?[\d.]+),(-?[\d.]+),(-?[\d.]+)")
# A question about a line along a water, not across it
ALONG_ASKED = re.compile(
    r"^(?!.*\b(?:across|short(?:er)?)\b).*(?:\balong\b|\blength(?:wise)?\b|\bend to end\b|"
    r"\b(?:entire|whole|full|long)\b|\bfrom (?:the |its )?(?:mouth|head|ocean|sea)\b)", re.IGNORECASE)

# A question whose answer is a picture of the water from the side
ASKED = re.compile(
    r"\bcross[ -]?sections?\b|\b(?:slice|cut) (?:through|across|along)\b|\btransects?\b|"
    r"\bfrom the side\b|\bwater column\b|\blayer(?:s|ed|ing)?\b|\bstratifi\w+|\bwell[ -]mixed\b|"
    r"\b(?:thermo|halo|pycno)clines?\b|"
    r"\b(?:with|by|over|at (?:each|every|all|different)) depths?\b|"
    r"\bhow (?:deep|far down) (?:does|do|is|are) the (?:\w+ ){0,3}?"
    r"(?:fresh|warm|cold|salt|oxygen|bloom|plankton|plume|corrosive|layer)", re.IGNORECASE)


@dataclass(frozen=True)
class Stations:
    """Where a line is on the model's grid; those on land are left out"""
    km: np.ndarray
    # Their places in fields.grid()
    cells: np.ndarray
    # The number of the water each is in
    waters: np.ndarray


@cache
def stations(line: Line) -> Stations:
    points = np.array(line.points)
    steps = np.diff(points, axis=0)
    middle = np.radians(points[:, 0].mean())
    lengths = np.hypot(steps[:, 0] * KM_PER_LAT, steps[:, 1] * KM_PER_LON * np.cos(middle))
    corners = np.concatenate([[0], np.cumsum(lengths)])
    km = np.linspace(0, corners[-1], min(MAX_STATIONS, 
                                             max(LEAST_STATIONS, int(corners[-1] / STATION_KM) + 2)))
    lat, lon = (np.interp(km, corners, points[:, i]) for i in (0, 1))
    place, wet = _cells_at(lat, lon)
    return Stations(km[wet], place[wet], fields.grid()["water"][place[wet]])


def _cells_at(lat, lon) -> tuple[np.ndarray, np.ndarray]:
    """The places in fields.grid() of some points, and which of them are in the
    model's sea. Cells on land, or in no water with a name, are not"""
    g = fields.grid()
    rows, cols = (np.abs(axis[:, None] - at).argmin(axis=0) for axis, at in zip(
        g["axes"], (lat, lon)))
    wanted = rows * g["shape"][1] + cols
    place = np.searchsorted(g["cells"], wanted).clip(max=g["cells"].size - 1)
    return place, (g["cells"][place] == wanted) & np.isfinite(fields.depths()[place])


def by_id(text) -> Line | None:
    """The line with an id: one placed by hand, or one that was worked out"""
    text = text.strip().lower()
    if not (found := ENDS.fullmatch(text)):
        return BY_ID.get(text)
    west, east = points = tuple(tuple(map(float, found.group(*pair))) for pair in ((1, 2), (3, 4)))
    line = Line(text, ACROSS, ("",), ("", ""), points)
    if not stations(line).km.size:
        return None
    is_north_south = abs(west[0] - east[0]) * KM_PER_LAT > (
        abs(west[1] - east[1]) * KM_PER_LON * np.cos(np.radians(west[0])))
    ends = ("south", "north") if is_north_south else ("west", "east")
    if is_north_south and west[0] > east[0]:
        ends = ends[::-1]
    name = regions()[regions_along(line)[0] - 1]["name"]
    return replace(line, waters=(name,), ends=tuple(f"the {end} shore" for end in ends))


@cache
def _across(name, numbers) -> Line | None:
    """The shortest straight line from shore to shore through the deepest point
    of a water, or of the line along it: that keeps to the main channel"""
    g, depth = fields.grid(), fields.depths()
    along = next((line for line in LINES if line.way == ALONG and name in line.waters), None)
    inside = np.isin(g["water"], list(numbers)) & np.isfinite(depth)
    if not inside.any():
        return None
    cells = stations(along).cells if along else np.flatnonzero(inside)
    cells = cells[inside[cells]]
    if not cells.size:
        cells = np.flatnonzero(inside)
    middle = cells[np.argmax(depth[cells])]
    lat, lon = float(g["lat"][middle]), float(g["lon"][middle])
    per_lon = KM_PER_LON * np.cos(np.radians(lat))
    away = np.arange(0, MAX_ACROSS_KM, 0.1)
    best = None
    for angle in np.radians(np.arange(0, 180, 10)):
        ends = []
        for sign in (-1, 1):
            lats = lat + sign * away * np.cos(angle) / KM_PER_LAT
            lons = lon + sign * away * np.sin(angle) / per_lon
            place, wet = _cells_at(lats, lons)
            if wet.all():
                break  # no shore that way
            last = int(np.argmin(wet)) - 1
            ends.append((float(away[last]), (round(float(lats[last]), 4), round(float(lons[last]), 4)),
                         set(place[:last + 1].tolist())))
        if len(ends) < 2 or len(ends[0][2] | ends[1][2]) < LEAST_CELLS:
            continue
        km = ends[0][0] + ends[1][0]
        if km <= MAX_ACROSS_KM and (best is None or km < best[0]):
            best = km, sorted((ends[0][1], ends[1][1]), key=lambda end: end[1])
    return by_id(",".join(f"{number:.4f}" for end in best[1] for number in end)) if best else None


def line_for(name, numbers, way=None) -> Line | None:
    """The line that shows a water best: a short one across it, if it is not to
    be `along`, or else the one placed by hand with the most of itself in it.
    `numbers` are its regions'"""
    def own(way):
        return min((line for line in LINES if line.way == way and name in line.waters),
                   key=lambda line: line.waters.index(name), default=None)

    if way != ALONG and (line := own(ACROSS) or _across(name, frozenset(numbers))):
        return line
    if line := own(ALONG):
        return line

    def km_in(line):
        at = stations(line)
        return float(np.isin(at.waters, list(numbers)).mean() * at.km[-1]) if at.km.size else 0

    best = max((line for line in LINES if way == ALONG or line.way == ACROSS), key=km_in)
    if km_in(best) < LEAST_KM:
        best = max(LINES, key=km_in)
    return best if km_in(best) >= LEAST_KM else None


def section_now(manifest, line, variable) -> tuple[float, Stations, np.ndarray, dict] | None:
    """The forecast along a line at the step that has begun: its hour, the
    stations, how deep the sea is at each, and by the depth of each level (the
    sea floor's is inf) the values there. None for a forecast that was made
    without the depths for it"""
    about = manifest["regions"]["full"].get("sections")
    if about is None:
        return None
    at = stations(line)
    floor = fields.depths()[at.cells]
    step = fields.step_now(fields.section_steps(manifest))
    table = decode_table(manifest["variables"][variable]["encoding"])
    levels = {level: {"surface": 0.0, "bottom": np.inf}.get(level) for level in about["levels"]}
    levels = {level: float(level) if deep is None else deep for level, deep in levels.items()}
    levels = {level: deep for level, deep in levels.items()
              if deep == np.inf or deep < np.nanmax(floor)}
    cells = fields.grid()["cells"][at.cells]
    frames = fields.section_frames(manifest, variable, list(levels), step)
    return about["hours"][step], at, floor, {
        deep: table[frame[cells]] for deep, frame in zip(levels.values(), frames)}


def profiles(at_depths, floor, wanted) -> np.ndarray:
    """The values at some depths, m, by station: on the straight line between
    the published ones, NaN below the sea floor"""
    out = np.full((floor.size, len(wanted)), np.nan)
    for i, bottom in enumerate(floor):
        known = {min(deep, bottom): values[i] for deep, values in at_depths.items()
                 if (deep == np.inf or deep < bottom) and np.isfinite(values[i])}
        if known:
            deeps = sorted(known)
            out[i] = np.where(np.array(wanted) <= bottom,
                              np.interp(wanted, deeps, [known[d] for d in deeps]), np.nan)
    return out


def regions_along(line) -> list[int]:
    """The numbers of the waters it goes through, the most of it first"""
    numbers, counts = np.unique(stations(line).waters, return_counts=True)
    return [int(n) for n in numbers[np.argsort(-counts)]]
