from datetime import date, timedelta

import numpy as np
from django.test import SimpleTestCase

from world.ask import series

FIRST = date(2013, 1, 1)
DAYS = 4383  # to the end of 2024
DATES = [FIRST + timedelta(days=i) for i in range(DAYS)]
SEASON = 10 - 5 * np.cos(2 * np.pi * np.arange(DAYS) / 365.25)


def noise(seed, likeness=0.0, size=DAYS):
    values = np.random.default_rng(seed).normal(size=size)
    for i in range(1, size):
        values[i] += likeness * values[i - 1]
    return values


def at(day):
    return (day - FIRST).days


class TrendTests(SimpleTestCase):
    def test_finds_the_slope_under_the_season(self):
        values = SEASON + 0.05 * np.arange(DAYS) / 365.25 + 0.1 * noise(1)
        values[100:140] = np.nan
        found = series.trend(series.monthly(FIRST, values))
        self.assertAlmostEqual(found.slope, 0.05, delta=0.005)
        self.assertTrue(found.is_clear)
        self.assertTrue(found.low <= found.slope <= found.high)
        self.assertEqual(found.years, list(range(2013, 2025)))

    def test_noise_is_seldom_a_trend(self):
        clear = sum(series.trend(
            [(2013 + i // 12, i % 12 + 1, v) for i, v in enumerate(noise(seed, size=144))]
        ).is_clear for seed in range(200))
        self.assertLess(clear, 20)

    def test_one_month_of_the_year(self):
        values = SEASON + np.array([(d.year - 2013) * (d.month == 8) for d in DATES])
        months = series.monthly(FIRST, values)
        self.assertAlmostEqual(series.trend(months, 8).slope, 1, delta=0.01)
        self.assertFalse(series.trend(months, 2).is_clear)

    def test_too_few_years(self):
        self.assertIsNone(series.trend(series.monthly(FIRST, SEASON[:1500])))
        self.assertIsNone(series.trend(series.monthly(FIRST, np.full(DAYS, np.nan))))


class EventTests(SimpleTestCase):
    def spells(self, *spells, **options):
        values = SEASON + 0.1 * noise(2)
        for start, days in spells:
            values[at(start):at(start) + days] += 5
        return series.events(FIRST, values, **options)

    def test_finds_a_spell_by_its_dates(self):
        longest = max(self.spells((date(2015, 7, 1), 40)), key=lambda e: e.days)
        self.assertEqual((longest.start, longest.end, longest.days),
                         (date(2015, 7, 1), date(2015, 8, 9), 40))
        self.assertAlmostEqual(longest.mean_difference, 5, delta=0.6)

    def test_over_new_year_and_29_february(self):
        for start in (date(2015, 12, 20), date(2016, 2, 20)):
            longest = max(self.spells((start, 25)), key=lambda e: e.days)
            self.assertEqual((longest.start, longest.days), (start, 25))

    def test_two_days_between_do_not_end_it_and_three_do(self):
        for gap, days in ((2, 22), (3, 10)):
            found = self.spells((date(2015, 7, 1), 10), (date(2015, 7, 11 + gap), 10), limit=17)
            self.assertEqual(found[0].days, days)

    def test_four_days_are_no_event(self):
        self.assertEqual(self.spells((date(2015, 7, 1), 4), limit=17), [])

    def test_low_and_missing_days(self):
        values = SEASON.copy()
        values[at(date(2018, 5, 1)):at(date(2018, 5, 11))] = 0
        values[at(date(2019, 5, 1)):at(date(2019, 6, 1))] = np.nan
        [found] = series.events(FIRST, values, is_high=False, limit=1)
        self.assertEqual((found.start, found.days, found.peak), (date(2018, 5, 1), 10, 0))


class LinkTests(SimpleTestCase):
    def test_finds_which_comes_first(self):
        one = noise(3, 0.8)
        other = -np.roll(one, 12) + noise(4)
        one[500:560] = np.nan
        found = series.link(FIRST, SEASON + one, 2 * SEASON + other, 30)
        self.assertEqual(found.lag, 12)
        self.assertLess(found.r, -0.5)
        self.assertTrue(found.stands_out)
        self.assertEqual(series.link(FIRST, other, one, 30).lag, -12)

    def test_the_season_alone_is_no_link(self):
        found = series.link(FIRST, SEASON + noise(5), SEASON + noise(6), 30)
        self.assertLess(abs(found.r), 0.1)

    def test_slow_series_seldom_stand_out(self):
        found = [series.link(FIRST, noise(2 * i, 0.97), noise(2 * i + 1, 0.97), 10).stands_out
                 for i in range(10, 30)]
        self.assertLess(sum(found), 6)
