"""Tests for the forecast movies' moorings (moorings.py): reading the NWS
forecast's times, its wind as velocities, and measured wind by the hour.
No network access.

Run from backend/:  uv run --group pipeline python -m unittest discover -s oceanpipe/tests
"""

import datetime as dt
import unittest
from unittest import mock

from oceanpipe.moorings import (
    MOORINGS,
    bin_observations,
    fill_gaps,
    hourly,
    parse_valid_time,
    to_uv,
    wind_for,
)

START = dt.datetime(2026, 12, 22, tzinfo=dt.timezone.utc).timestamp()


def obs(minutes: float, speed, direction):
    t = dt.datetime.fromtimestamp(START + minutes * 60, dt.timezone.utc)
    return {
        "properties": {
            "timestamp": t.isoformat(),
            "windSpeed": {"value": speed},
            "windDirection": {"value": direction},
        }
    }


class TimesTest(unittest.TestCase):
    def test_valid_time_spans(self):
        a, b = parse_valid_time("2026-12-22T06:00:00+00:00/PT2H")
        self.assertEqual(a, START + 6 * 3600)
        self.assertEqual(b, a + 2 * 3600)
        a, b = parse_valid_time("2026-12-22T00:00:00+00:00/P1DT3H")
        self.assertEqual(b - a, 27 * 3600)
        a, b = parse_valid_time("2026-12-22T00:00:00+00:00/PT30M")
        self.assertEqual(b - a, 1800)
        with self.assertRaises(ValueError):
            parse_valid_time("2026-12-22T00:00:00+00:00/X")

    def test_hourly_spreads_each_value_over_its_span(self):
        values = [
            {"validTime": "2026-12-22T01:00:00+00:00/PT2H", "value": 10},
            {"validTime": "2026-12-22T03:00:00+00:00/PT1H", "value": None},
            {"validTime": "2026-12-22T04:00:00+00:00/PT1H", "value": 20},
        ]
        self.assertEqual(hourly(values, START, 6), [None, 10.0, 10.0, None, 20.0, None])


class WindTest(unittest.TestCase):
    def test_wind_from_is_turned_into_where_it_blows(self):
        # a north wind (from 0°) blows south
        u, v = to_uv(36, 0)
        self.assertAlmostEqual(u, 0)
        self.assertAlmostEqual(v, -10)
        # a west wind (from 270°) blows east
        u, v = to_uv(36, 270)
        self.assertAlmostEqual(u, 10)
        self.assertAlmostEqual(v, 0)

    def test_observations_are_averaged_as_vectors_by_hour(self):
        binned = bin_observations(
            [
                # hour 0: east and north winds average to the north-east
                obs(-10, 36, 90),
                obs(20, 36, 0),
                # hour 1: a calm with no direction counts as calm
                obs(60, 0, None),
                # a direction-less report of a wind is skipped
                obs(65, 10, None),
                # hour 3: a missing speed is skipped
                obs(180, None, 90),
            ],
            START,
            4,
        )
        u, v = binned[0]
        self.assertAlmostEqual(u, -5)
        self.assertAlmostEqual(v, -5)
        self.assertAlmostEqual(binned[1][0], 0)
        self.assertAlmostEqual(binned[1][1], 0)
        self.assertIsNone(binned[2])
        self.assertIsNone(binned[3])

    def test_short_gaps_are_filled_long_ones_are_not(self):
        u = [1.0, None, 3.0, None, None, None, 7.0, None]
        v = [0.0, None, 0.0, None, None, None, 0.0, None]
        source = ["observed", None, "forecast", None, None, None, "forecast", None]
        fill_gaps(u, v, source)
        self.assertAlmostEqual(u[1], 2.0)
        self.assertEqual(source[1], "observed")
        # three hours is too long, and the end has nothing after it
        self.assertEqual(u[3:6], [None, None, None])
        self.assertIsNone(u[7])


class FakeNws:
    """The NWS for one point: a forecast from hour 3, and a station that
    measured the hours before."""

    def get(self, url, params=None):
        if "/points/" in url:
            return {
                "properties": {
                    "forecastGridData": "https://api.weather.gov/gridpoints/SEW/1,1"
                }
            }
        if "/gridpoints/" in url:
            span = "2026-12-22T03:00:00+00:00/PT70H"
            return {
                "properties": {
                    "forecastOffice": "https://api.weather.gov/offices/SEW",
                    "updateTime": "2026-12-22T12:00:00+00:00",
                    "windSpeed": {"values": [{"validTime": span, "value": 36}]},
                    "windDirection": {"values": [{"validTime": span, "value": 180}]},
                }
            }
        if url.endswith("/observations"):
            return {"features": [obs(h * 60, 18, 270) for h in range(3)]}
        if "/stations/" in url:
            return {"properties": {"name": "Somewhere"}}
        raise AssertionError(url)


class WindForTest(unittest.TestCase):
    def test_measured_before_the_forecast_and_forecast_after(self):
        mooring = {**MOORINGS[1], "stations": ["XXXX1"]}
        with mock.patch("oceanpipe.moorings.time.time", return_value=START + 30 * 3600):
            wind = wind_for(FakeNws(), mooring, START, hours=6)
        self.assertEqual(wind["source"], ["observed"] * 3 + ["forecast"] * 3)
        self.assertAlmostEqual(wind["u"][0], 5)
        # a south wind blows north
        self.assertAlmostEqual(wind["v"][4], 10)
        self.assertEqual(wind["station"], {"id": "XXXX1", "name": "Somewhere"})
        self.assertEqual(wind["forecast"]["office"], "SEW")

    def test_moorings_are_the_movies(self):
        ids = [m["id"] for m in MOORINGS]
        self.assertEqual(len(set(ids)), len(ids))
        for m in MOORINGS:
            self.assertIn(m["knots"], (10, 20))
            self.assertTrue(m["stations"])
            self.assertTrue(42 < m["lat"] < 52 and -130 < m["lon"] < -122)


if __name__ == "__main__":
    unittest.main()
