"""What a daily series over the years shows: where it is heading, when it was
far from usual, and whether it moves with another one. Only the maths: no
files, no database. A series is its first day and a value for every day from
then on, NaN where there is none."""

from datetime import date, timedelta
from functools import cache
from typing import NamedTuple

import numpy as np

# The usual marine heatwave definition (Hobday et al. 2016,
# doi:10.1016/j.pocean.2015.12.014): beyond the 90th percentile of the days
# around the date, for 5 days or more; 2 days in between do not end one
WINDOW_DAYS = 5  # either side
SMOOTH_DAYS = 15  # either side
SHORTEST_EVENT = 5
LONGEST_GAP = 2
YEAR = 366
# A month with fewer days, or a year with fewer months, is left out
MONTH_DAYS = 20
YEAR_MONTHS = 9
# For a 95% range
Z = 1.96


class Usual(NamedTuple):
    """For each day of the series, what is usual on its date"""
    mean: np.ndarray
    low: np.ndarray
    high: np.ndarray


class Trend(NamedTuple):
    """Change a year, and the 95% range of that"""
    slope: float
    low: float
    high: float
    years: list[int]

    @property
    def is_clear(self):
        return self.low > 0 or self.high < 0


class Event(NamedTuple):
    start: date
    end: date
    days: int
    peak_day: date
    peak: float
    # From the usual for the date
    mean_difference: float
    peak_difference: float


class Link(NamedTuple):
    """`lag`: by how many days the first series is ahead of the second.
    `lags`: those around it that fit about as well. `by_chance`: how strong the
    best fit is with one series moved by whole years, for every number of them"""
    lag: int
    r: float
    r_same_day: float
    lags: tuple[int, int]
    by_chance: list[float]

    @property
    def stands_out(self):
        return abs(self.r) > max(self.by_chance, default=1)


@cache
def _dates(first: date, count: int) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Each day's year, month, and place in a leap year from 0, so that a date
    has the same place in every year"""
    days = [first + timedelta(days=i) for i in range(count)]
    return (np.array([d.year for d in days]), np.array([d.month for d in days]),
            np.array([d.replace(year=2000).timetuple().tm_yday - 1 for d in days]))


def usual(first: date, values: np.ndarray) -> Usual:
    years, _, places = _dates(first, len(values))
    table = np.full((years[-1] - years[0] + 1, YEAR), np.nan)
    table[years - years[0], places] = values
    found = np.full((3, YEAR), np.nan)
    for place in range(YEAR):
        around = table[:, np.arange(place - WINDOW_DAYS, place + WINDOW_DAYS + 1) % YEAR]
        around = around[np.isfinite(around)]
        if around.size:
            found[:, place] = around.mean(), *np.percentile(around, [10, 90])
    # Goes round at the year's end
    wrapped = np.concatenate([found[:, -SMOOTH_DAYS:], found, found[:, :SMOOTH_DAYS]], axis=1)
    kernel = np.ones(2 * SMOOTH_DAYS + 1) / (2 * SMOOTH_DAYS + 1)
    return Usual(*(np.convolve(row, kernel, "valid")[places] for row in wrapped))


def monthly(first: date, values: np.ndarray) -> list[tuple[int, int, float]]:
    """(year, month, mean) of the months with enough days"""
    years, months, _ = _dates(first, len(values))
    valid = np.isfinite(values)
    number = (years * 12 + months - 1)[valid]
    if not number.size:
        return []
    start = number[0]
    days = np.bincount(number - start)
    sums = np.bincount(number - start, values[valid])
    return [(int(start + i) // 12, int(start + i) % 12 + 1, float(sums[i] / days[i]))
            for i in np.flatnonzero(days >= MONTH_DAYS)]


def trend(months, calendar_month=None) -> Trend | None:
    """Of (year, month, value): the median of the slopes between all pairs of
    years (Theil-Sen), each year being its mean difference from what its months
    usually are. The range is Sen's, made wider when one year is like the next,
    as then there are fewer years' worth of evidence."""
    by_month: dict[int, list] = {}
    for year, month, value in months:
        if np.isfinite(value) and calendar_month in (None, month):
            by_month.setdefault(month, []).append((year, value))
    differences: dict[int, list] = {}
    for rows in by_month.values():
        mean = np.mean([value for _, value in rows])
        for year, value in rows:
            differences.setdefault(year, []).append(value - mean)
    needed = 1 if calendar_month else YEAR_MONTHS
    years = np.array(sorted(y for y, d in differences.items() if len(d) >= needed))
    n = len(years)
    if n < 8:
        return None
    values = np.array([np.mean(differences[y]) for y in years])
    i, j = np.triu_indices(n, 1)
    slopes = np.sort((values[j] - values[i]) / (years[j] - years[i]))
    slope = float(np.median(slopes))

    rest = values - slope * years
    rest = rest - rest.mean()
    spread = float((rest ** 2).sum())
    likeness = float((rest[1:] * rest[:-1]).sum()) / spread if spread else 0
    # Twelve values make the likeness look smaller than it is, by about this
    likeness = min(max(likeness + (1 + 3 * likeness) / n, 0), 0.8)
    widen = np.sqrt((1 + likeness) / (1 - likeness))
    half = widen * Z * np.sqrt(n * (n - 1) * (2 * n + 5) / 18)
    outside = int((slopes.size - half) // 2)
    if outside < 0:
        # Too little evidence for a range: the widest there is, with zero in it
        return Trend(slope, min(float(slopes[0]), 0), max(float(slopes[-1]), 0), years.tolist())
    return Trend(slope, float(slopes[outside]), float(slopes[-1 - outside]), years.tolist())


def _runs(mask) -> list[tuple[int, int]]:
    """First and last place of each run of True"""
    edges = np.flatnonzero(np.diff(np.concatenate([[False], mask, [False]]).astype(int)))
    return [(int(a), int(b) - 1) for a, b in zip(edges[::2], edges[1::2])]


def events(first: date, values: np.ndarray, is_high=True, limit=None) -> list[Event]:
    """The spells beyond `limit`, or beyond what nine in ten days are around
    the date, in order of time"""
    normal = usual(first, values)
    bound = limit if limit is not None else normal.high if is_high else normal.low
    with np.errstate(invalid="ignore"):
        beyond = values > bound if is_high else values < bound
    spells: list[tuple[int, int]] = []
    for a, b in _runs(beyond):
        if b - a + 1 < SHORTEST_EVENT:
            continue
        if spells and a - spells[-1][1] - 1 <= LONGEST_GAP:
            a = spells.pop()[0]
        spells.append((a, b))
    found = []
    for a, b in spells:
        difference = (values - normal.mean)[a:b + 1]
        # Beyond a fixed limit the extreme itself counts, else the one for the date
        extreme = values[a:b + 1] if limit is not None else difference
        peak = a + int(np.nanargmax(extreme) if is_high else np.nanargmin(extreme))
        found.append(Event(
            first + timedelta(days=a), first + timedelta(days=b), b - a + 1,
            first + timedelta(days=peak), float(values[peak]),
            float(np.nanmean(difference)), float(difference[peak - a])))
    return found


def _correlations(a, b, lags) -> np.ndarray:
    """Of a on one day with b `lag` days later"""
    found = []
    for lag in lags:
        x, y = (a[:a.size - lag], b[lag:]) if lag >= 0 else (a[-lag:], b[:lag])
        valid = np.isfinite(x) & np.isfinite(y)
        x, y = x[valid], y[valid]
        if x.size < YEAR or not x.std() or not y.std():
            found.append(0.0)
        else:
            found.append(float(np.corrcoef(x, y)[0, 1]))
    return np.array(found)


def link(first: date, a: np.ndarray, b: np.ndarray, max_lag: int) -> Link:
    """How two series over the same days move together, their seasons apart.
    Slow series look alike by chance, and the best of many lags more so. So the
    same search is made with one of them moved by whole years, going round at
    the end: what is really between them is lost then, and chance is not."""
    a, b = a - usual(first, a).mean, b - usual(first, b).mean
    lags = np.arange(-max_lag, max_lag + 1)
    r = _correlations(a, b, lags)
    best = int(np.argmax(np.abs(r)))
    near_best = r * np.sign(r[best]) >= 0.95 * abs(r[best])
    low = high = best
    while low > 0 and near_best[low - 1]:
        low -= 1
    while high < lags.size - 1 and near_best[high + 1]:
        high += 1
    by_chance = [float(np.abs(_correlations(a, np.roll(b, round(k * 365.25)), lags)).max())
                 for k in range(1, round(a.size / 365.25))]
    return Link(int(lags[best]), float(r[best]), float(r[max_lag]),
                (int(lags[low]), int(lags[high])), by_chance)
