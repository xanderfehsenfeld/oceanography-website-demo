"""Tests for the bloom step: the start-date detection on made-up series,
the frame bytes, and the regional statistics recomputed from written frames.
No network access.

Run from backend/:  uv run --group pipeline python -m unittest discover -s oceanpipe/tests
"""

import datetime as dt
import gzip
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np

from oceanpipe import bloom
from oceanpipe.bloom import (
    DEFINITION,
    NO_BLOOM,
    Definition,
    bloom_start,
    median_start,
    region_stats,
    smooth,
    stats_json,
    to_bytes,
    trend,
)
from oceanpipe.common import NO_DATA, write_gz, write_json

YEAR = 2019  # not a leap year
DAYS = 365


def doy(month: int, day: int, year: int = YEAR) -> int:
    return (dt.date(year, month, day) - dt.date(year, 1, 1)).days + 1


def seasonal(start: int, end: int = 270, low: float = 0.2, high: float = 4.0, ramp: int = 10) -> np.ndarray:
    """Low in winter, rising over `ramp` days from day-of-year `start`, high
    until `end`, then low again."""
    d = np.arange(1, DAYS + 1, dtype=np.float64)
    up = np.clip((d - start) / ramp, 0, 1) if ramp else (d >= start)
    down = np.clip((end - d) / ramp, 0, 1) if ramp else (d < end)
    return (low + (high - low) * np.minimum(up, down)).astype(np.float32)


class SmoothTests(unittest.TestCase):
    def test_centred_mean_with_shrinking_ends(self):
        s = np.arange(10, dtype=np.float32)
        out = smooth(s, 3)
        np.testing.assert_allclose(out[1:-1], s[1:-1])  # a straight line is unchanged
        np.testing.assert_allclose(out[[0, -1]], [0.5, 8.5])  # two-day means at the ends

    def test_one_day_is_no_smoothing(self):
        s = np.array([1.0, 5.0, 2.0], np.float32)
        np.testing.assert_array_equal(smooth(s, 1), s)

    def test_columns_are_independent(self):
        s = np.stack([np.arange(9.0), np.ones(9)], axis=1).astype(np.float32)
        out = smooth(s, 5)
        np.testing.assert_allclose(out[:, 1], 1.0)
        np.testing.assert_allclose(out[2:-2, 0], np.arange(2.0, 7.0))


class DetectionTests(unittest.TestCase):
    def test_clear_bloom_is_dated_where_it_crosses_the_threshold(self):
        # Low all winter, then high from 20 March for five months: the median
        # of the year is the low value, and the 7-day mean leaves it three
        # days before the step, when the window first reaches a high day.
        series = seasonal(start=doy(3, 20), end=doy(8, 20), ramp=0)
        start, threshold = bloom_start(series, YEAR)
        self.assertAlmostEqual(float(threshold), 0.2 * 1.05, places=5)
        self.assertEqual(int(start), doy(3, 20) - 3)
        unsmoothed, _ = bloom_start(series, YEAR, Definition(smooth_days=1))
        self.assertEqual(int(unsmoothed), doy(3, 20))

        # A gradual bloom: the start is the first day its smoothed value is above the line
        d = np.arange(1, DAYS + 1)
        series = (0.2 + 4.0 * np.exp(-(((d - 170) / 45.0) ** 2))).astype(np.float32)
        start, threshold = bloom_start(series, YEAR)
        smoothed = smooth(series, DEFINITION.smooth_days)
        self.assertEqual(int(start), int(np.argmax(smoothed > threshold)) + 1)
        self.assertTrue(doy(3, 1) < int(start) < doy(6, 1))

    def test_flat_series_has_no_bloom(self):
        for value in (0.0, 1.3):
            start, _ = bloom_start(np.full(DAYS, value, np.float32), YEAR)
            self.assertEqual(int(start), 0)

    def test_noise_about_a_constant_has_no_persistent_rise(self):
        rng = np.random.default_rng(3)
        series = (1.0 + 0.02 * rng.standard_normal((DAYS, 200))).astype(np.float32)
        start, _ = bloom_start(series, YEAR)
        # 2% day-to-day noise never holds the 7-day mean 5% above the median for 14 days
        self.assertEqual(int((start > 0).sum()), 0)

    def test_noisy_bloom_is_found_within_a_few_days_of_the_clean_one(self):
        d = np.arange(1, DAYS + 1)
        clean = (0.3 + 5.0 * np.exp(-(((d - 160) / 40.0) ** 2))).astype(np.float32)
        expected, _ = bloom_start(clean, YEAR)
        rng = np.random.default_rng(4)
        noisy = clean[:, None] * np.exp(0.15 * rng.standard_normal((DAYS, 300))).astype(np.float32)
        start, _ = bloom_start(noisy, YEAR)
        self.assertTrue((start > 0).all())
        # 15% day-to-day noise moves the date by days, not by weeks
        self.assertLessEqual(np.median(np.abs(start - int(expected))), 10)
        self.assertLessEqual(np.abs(start - int(expected)).max(), 21)

    def test_early_spike_that_does_not_persist_is_skipped(self):
        d = np.arange(1, DAYS + 1)
        series = (0.3 + 5.0 * np.exp(-(((d - 170) / 40.0) ** 2))).astype(np.float32)
        expected, _ = bloom_start(series, YEAR)
        spiked = series.copy()
        spike = doy(2, 5)
        spiked[spike - 1 : spike + 4] = 6.0  # five days in early February
        start, threshold = bloom_start(spiked, YEAR)
        self.assertGreater(float(smooth(spiked, 7)[spike + 1]), float(threshold))  # the spike is above the line
        # (five more high days raise the year's median a little, hence "about")
        self.assertLessEqual(abs(int(start) - int(expected)), 3)
        # ...but a shorter persistence requirement would have taken it
        short, _ = bloom_start(spiked, YEAR, Definition(persist_days=3))
        self.assertLess(int(short), doy(2, 15))

    def test_bloom_outside_the_window_is_not_a_spring_bloom(self):
        d = np.arange(1, DAYS + 1)
        autumn = (0.3 + 5.0 * np.exp(-(((d - 290) / 20.0) ** 2))).astype(np.float32)
        start, _ = bloom_start(autumn, YEAR)
        self.assertEqual(int(start), 0)
        # the same series is found once the window reaches it
        wide = Definition(window_end=(12, 31))
        start, _ = bloom_start(autumn, YEAR, wide)
        self.assertGreater(int(start), doy(8, 1))

    def test_already_above_on_new_year_s_day_waits_for_a_rise(self):
        d = np.arange(1, DAYS + 1)
        series = (0.3 + 5.0 * np.exp(-(((d - 170) / 40.0) ** 2))).astype(np.float32)
        winter = series.copy()
        winter[:30] = 6.0  # high through January, left over from the year before
        start, threshold = bloom_start(winter, YEAR)
        above = smooth(winter, DEFINITION.smooth_days) > threshold
        self.assertTrue(above[0])
        # the start is the first day above the line after the winter values end
        self.assertEqual(int(start), 40 + int(np.argmax(above[40:])) + 1)
        self.assertGreater(int(start), doy(3, 1))

    def test_window_follows_the_calendar_in_leap_years(self):
        self.assertEqual(DEFINITION.window(2019), (0, 211))
        self.assertEqual(DEFINITION.window(2020), (0, 212))
        with self.assertRaises(AssertionError):
            bloom_start(np.zeros(365, np.float32), 2020)

    def test_many_cells_at_once_match_one_at_a_time(self):
        rng = np.random.default_rng(5)
        d = np.arange(1, DAYS + 1)[:, None]
        peak = rng.uniform(100, 220, 50)
        series = (0.2 + 4.0 * np.exp(-(((d - peak) / 35.0) ** 2)) * np.exp(0.1 * rng.standard_normal((DAYS, 50)))).astype(np.float32)
        series[:, 7] = np.nan  # a cell with no data
        start, threshold = bloom_start(series, YEAR)
        for i in range(50):
            one, thr = bloom_start(series[:, i], YEAR)
            self.assertEqual(int(start[i]), int(one))
        self.assertEqual(int(start[7]), 0)
        self.assertTrue(np.isnan(threshold[7]))


class FrameTests(unittest.TestCase):
    def test_no_bloom_and_land_are_never_a_day(self):
        start = np.array([0, 75, 213, 0], np.int16)
        valid = np.array([True, True, True, False])
        self.assertEqual(to_bytes(start, valid).tolist(), [NO_BLOOM, 75, 213, NO_DATA])
        self.assertNotIn(0, to_bytes(start, valid))
        # the encoding is the identity, so the site reads bytes as days
        np.testing.assert_array_equal(bloom.START.decode(np.arange(254, dtype=np.uint8)), np.arange(254))

    def test_median_over_years_needs_enough_years(self):
        frames = np.array(
            [
                [80, 80, NO_DATA, 90],
                [90, NO_BLOOM, NO_DATA, 91],
                [100, NO_BLOOM, NO_DATA, 95],
                [101, 70, NO_DATA, NO_BLOOM],
            ],
            np.uint8,
        )
        self.assertEqual(median_start(frames, min_years=3).tolist(), [95, NO_BLOOM, NO_DATA, 91])
        # 90.5 rounds up, not to even
        self.assertEqual(median_start(frames[:2, :1], min_years=2).tolist(), [85])
        self.assertEqual(median_start(np.array([[90], [91]], np.uint8), min_years=2).tolist(), [91])


class StatsTests(unittest.TestCase):
    def test_quartiles_leave_out_cells_without_a_start(self):
        frame = np.array([[60, 70, 80, 90, 100, NO_BLOOM, NO_DATA]], np.uint8)
        masks = {"all": np.ones((1, 7), bool), "west": np.array([[True, True, True, False, False, False, False]])}
        s = region_stats(frame, masks)
        self.assertEqual(s["all"], {"cells": 6, "found": 5, "median": 80.0, "q25": 70.0, "q75": 90.0})
        self.assertEqual(s["west"]["median"], 70.0)

    def test_trend_recovers_a_known_slope_and_its_interval(self):
        years = list(range(2013, 2025))
        exact = trend(years, [100 - 0.8 * (y - 2013) for y in years])
        self.assertAlmostEqual(exact["slope"], -0.8)
        self.assertAlmostEqual(exact["ci95"], 0.0)
        self.assertTrue(exact["distinguishable"])
        self.assertAlmostEqual(exact["intercept"], 100 - 0.8 * 5.5)
        self.assertEqual(exact["meanYear"], 2018.5)

        # Compared with the textbook formulas written out longhand
        y = [94, 99, 88, 87, 102, 107, 78, 94, 89, 98, 103, 89]
        t = trend(years, y)
        x = np.array(years, float)
        slope, intercept = np.polyfit(x, y, 1)
        resid = np.array(y) - (slope * x + intercept)
        se = np.sqrt(resid @ resid / 10 / ((x - x.mean()) ** 2).sum())
        self.assertAlmostEqual(t["slope"], slope, places=9)
        self.assertAlmostEqual(t["ci95"], 2.228 * se, places=9)  # t(0.975, 10 df)
        self.assertFalse(t["distinguishable"])

    def test_trend_skips_missing_years_and_refuses_too_few(self):
        t = trend([2013, 2014, 2015, 2016], [10.0, float("nan"), 12.0, 13.0])
        self.assertEqual(t["n"], 3)
        self.assertAlmostEqual(t["slope"], 1.0)
        self.assertIsNone(trend([2013, 2014], [1.0, 2.0])["slope"])

    def test_statistics_recomputed_from_the_written_frames_agree(self):
        rng = np.random.default_rng(6)
        shape = (30, 20)
        water = rng.random(shape) > 0.3
        masks = {"all": water, "north": water & (np.arange(30)[:, None] >= 15)}
        years = list(range(2013, 2025))
        frames = []
        for _ in years:
            start = rng.integers(40, 150, shape).astype(np.int16)
            start[rng.random(shape) < 0.05] = 0
            frames.append(to_bytes(start, water))
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(bloom, "OUT", Path(tmp)):
            files = []
            for year, frame in zip(years, frames):
                write_gz(Path(tmp) / f"start/{year}.bin.gz", frame.tobytes())
                files.append(f"start/{year}.bin.gz")
            write_json(Path(tmp) / "manifest.json", {"years": years, "start": {"files": files}})
            write_json(Path(tmp) / "regions.json", stats_json(years, frames, masks))
            self.assertLess(bloom.check_outputs(masks), 1e-4)

            # A frame that disagrees with the statistics is caught
            stats = json.loads((Path(tmp) / "regions.json").read_text())
            stats["regions"]["north"]["median"][3] += 2
            (Path(tmp) / "regions.json").write_text(json.dumps(stats))
            self.assertGreaterEqual(bloom.check_outputs(masks), 2 - 1e-4)

            # and the frames read back are the frames written
            back = np.frombuffer(gzip.decompress((Path(tmp) / files[0]).read_bytes()), np.uint8).reshape(shape)
            np.testing.assert_array_equal(back, frames[0])


if __name__ == "__main__":
    unittest.main()
