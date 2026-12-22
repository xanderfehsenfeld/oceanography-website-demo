"""Tests for the outlook's inputs: the calendar and rank the site mirrors
(app/interactive/ocean/forecast and lib/ocean/outlook.ts), the coarse blocks
of the hindcast and the daily means of the forecast. No network access.

Run from backend/:  uv run --group pipeline python -m unittest discover -s oceanpipe/tests
"""

import datetime as dt
import unittest

import numpy as np

from oceanpipe.forecast import DAILY, daily_path
from oceanpipe.outlook import COMPARABLE, calendar_day, coarsen, daily_means, in_window, rank, water_counts


class CalendarTest(unittest.TestCase):
    def test_calendar_day(self):
        self.assertEqual(calendar_day(dt.date(2023, 1, 1)), 0)
        self.assertEqual(calendar_day(dt.date(2023, 12, 31)), 364)
        self.assertEqual(calendar_day(dt.date(2024, 2, 29)), calendar_day(dt.date(2024, 2, 28)))
        self.assertEqual(calendar_day(dt.date(2024, 3, 1)), calendar_day(dt.date(2023, 3, 1)))

    def test_window_wraps_the_new_year(self):
        days = np.arange(365)
        inside = np.flatnonzero(in_window(days, calendar_day(dt.date(2020, 1, 3)), 5))
        self.assertEqual(sorted(inside.tolist()), [0, 1, 2, 3, 4, 5, 6, 7, 362, 363, 364])

    def test_rank_counts_ties_as_half(self):
        self.assertEqual(rank(np.array([1.0, 2.0, 2.0, 3.0]), 2.0), 50.0)
        self.assertEqual(rank(np.arange(1.0, 101.0), 0.0), 0.0)
        self.assertEqual(rank(np.arange(1.0, 101.0), 101.0), 100.0)


class BlocksTest(unittest.TestCase):
    def test_water_counts(self):
        water = np.array([[1, 1, 0], [1, 0, 0], [1, 1, 1]], bool)
        np.testing.assert_array_equal(water_counts(water, 2), [[3, 0], [2, 1]])

    def test_coarsen_is_the_mean_of_the_water_cells(self):
        # Two fine blocks of 3 and 1 water cells, means 10 and 30: the
        # coarse block's mean over its 4 cells is 15
        fine = np.array([[[10.0, 30.0]]], np.float32)  # (days, rows, cols)
        weights = np.array([[3, 1]])
        np.testing.assert_allclose(coarsen(fine, weights, 2), [[[15.0]]])

    def test_coarsen_leaves_out_missing_blocks(self):
        fine = np.array([[[np.nan, 30.0]], [[np.nan, np.nan]]], np.float32)
        out = coarsen(fine, np.array([[3, 1]]), 2)
        self.assertEqual(out[0, 0, 0], 30.0)
        self.assertTrue(np.isnan(out[1, 0, 0]))

    def test_nitrate_is_not_compared(self):
        # The pipeline's check: the forecast model's nitrate is systematically
        # lower than the hindcast's (README.md, "The forecast outlook")
        self.assertIs(COMPARABLE["NO3"], False)
        self.assertIs(COMPARABLE["temp"], True)


class DailyMeansTest(unittest.TestCase):
    def frames(self, hours):
        return [np.full((2, 2), h, np.float32) for h in hours]

    def test_hourly_days(self):
        hours = list(range(73))
        means = daily_means(hours, self.frames(hours))
        self.assertEqual([float(m[0, 0]) for m in means], [11.5, 35.5, 59.5])

    def test_four_hourly_days(self):
        hours = list(range(0, 73, 4))
        means = daily_means(hours, self.frames(hours))
        self.assertEqual([float(m[0, 0]) for m in means], [10.0, 34.0, 58.0])

    def test_a_short_forecast_has_no_later_days(self):
        hours = list(range(0, 30))
        means = daily_means(hours, self.frames(hours))
        self.assertIsNotNone(means[0])
        self.assertIsNone(means[1])
        self.assertIsNone(means[2])

    def test_land_stays_missing(self):
        frames = [np.array([[1.0, np.nan]], np.float32) for _ in range(24)]
        mean = daily_means(list(range(24)), frames, days=1)[0]
        self.assertEqual(mean[0, 0], 1.0)
        self.assertTrue(np.isnan(mean[0, 1]))

    def test_daily_files_the_site_reads(self):
        from pathlib import Path

        self.assertEqual(daily_path(Path("f"), "full", "temp", "surface", 2), Path("f/full/temp/surface/day2.bin.gz"))
        self.assertIn("bottom", DAILY["oxygen"])


if __name__ == "__main__":
    unittest.main()
