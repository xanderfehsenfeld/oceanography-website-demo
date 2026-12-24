import gzip
from datetime import UTC, date, datetime, timedelta
from unittest.mock import patch

import numpy as np
import responses
from django.test import SimpleTestCase

from world.ask import digest, fields, ocean, outlines, plumes, scenes, tools
from world.ask.ocean import BASE, NO_DATA
from world.ask.regions import model_cells, regions

SIZE = 24
LAT = [47.5 + 0.005 * i for i in range(SIZE)]
LON = [-122.6 + 0.0075 * i for i in range(SIZE)]
SALT = {"min": 0, "max": 25.4, "scale": "linear"}  # a byte is 0.1
NOW = datetime(2026, 12, 22, 5, 30, tzinfo=UTC)


def number(name):
    return next(i for i, r in enumerate(regions(), 1) if r["name"] == name)


def zipped(values):
    return gzip.compress(np.asarray(values, np.uint8).tobytes())


class FieldTests(SimpleTestCase):
    """A made-up sea of 24 x 24 cells of about 0.5 km: Elliott Bay in its east,
    Central Puget Sound in its west, land along the south"""

    def setUp(self):
        self.water = np.full((SIZE, SIZE), number("Central Puget Sound"))
        self.water[:, SIZE // 2:] = number("Elliott Bay")
        self.water[:2] = 0
        for patched in (
            patch("world.ask.fields.model_cells", lambda: self.water.ravel()),
            patch("world.ask.fields.timezone.now", return_value=NOW),
            # At the middle of the east side
            patch("world.ask.plumes.RIVERS", [("Test River", LAT[12], LON[-1])]),
        ):
            patched.start()
            self.addCleanup(patched.stop)
        fields._newest.clear()
        self.addCleanup(fields._newest.clear)
        self.clear()
        self.addCleanup(self.clear)
        mocked = responses.RequestsMock(assert_all_requests_are_fired=False)
        mocked.start()
        self.addCleanup(mocked.stop)
        self.get = mocked.get
        self.get(f"{BASE}/grid.json", json={"lat": LAT, "lon": LON})
        self.get(f"{BASE}/forecast/latest.json", json={"manifest": "d/manifest.json"})
        self.get(f"{BASE}/forecast/d/manifest.json", json={
            "date": "d", "start": "2026-12-22T00:00:00Z",
            "variables": {"salt": {"encoding": SALT}},
            "regions": {"full": {"series": {"salt": {"surface": {"hours": [0, 4, 8]}}}}}})

    def clear(self):
        for cached in (fields.grid, fields.depths, fields._frame, fields._maps, fields.daily, ocean.read_json,
                       plumes._neighbours, plumes._nearest_river, plumes.plumes_at, outlines._outlines):
            cached.cache_clear()

    def salt(self, step, values):
        self.get(f"{BASE}/forecast/d/full/salt/surface/{step:02}.bin.gz", body=zipped(values))

    def plume(self):
        """25 psu, and 15 within three cells of the river's mouth"""
        salt = np.full((SIZE, SIZE), 250)
        salt[9:16, -4:] = 150
        # as fresh, but joined to no river
        salt[20:23, 2:5] = 150
        salt[:2] = NO_DATA
        return salt

    def test_conditions_now_and_later(self):
        self.salt(1, self.plume())
        self.salt(2, np.full((SIZE, SIZE), 200))
        result = tools.run("forecast_conditions", {"water": "elliott bay", "variable": "salt"})
        # 28 of the bay's 22 x 12 cells are 10 psu fresher
        now, later = result["average"].values()
        self.assertAlmostEqual(now, 25 - 10 * 28 / 264, delta=0.02)
        self.assertEqual(later, 20)
        self.assertEqual(result["lowest_now"]["value"], 15)
        self.assertEqual(result["highest_now"]["value"], 25)

    def test_how_usual_a_season_is(self):
        # 20 psu, but 10 in the winter days of 2014, and a July unlike them
        days = [date(2013, 1, 1) + timedelta(days=i) for i in range(4 * 365 + 1)]
        values = np.array([10.0 if d.month in (12, 1) and d.year == 2014 else
                           99.0 if d.month == 7 else 20.0 for d in days])
        report = {"days": {"salt": {"surface": [12, 13, 14]}},
                  "usual": {"salt": {"percentile": [20, 21, 22]}}}
        with patch("world.ask.fields.daily", return_value=(days[0], values)), \
                patch("world.ask.tools.timezone.now", return_value=NOW), \
                patch("world.ask.digest.of_water", return_value=report):
            result = tools.run("how_usual", {
                "water": "Elliott Bay", "variable": "salt", "below": 15})
        # Nothing of July; both ends of the year
        self.assertEqual(result["lowest_and_highest"], [10, 20])
        self.assertEqual(result["percent_of_the_record_below_15"], 25)
        self.assertEqual(result["years_with_any_below_15"], [2014])
        self.assertIn("fresher than 80% of days",
                      result["forecast_each_day_against_the_record"][0])

    def test_trends_events_and_links(self):
        first = date(2013, 1, 1)
        days = np.arange(4383)
        # A slow change, a hot fortnight, and salt that follows 5 days later
        temp = 10 + days / 3652.5 + np.random.default_rng(1).normal(size=days.size) / 5
        temp[1000:1014] += 6
        series = {"temp": temp, "salt": np.roll(temp, 5)}
        with patch("world.ask.fields.daily", side_effect=lambda v, _: (first, series[v])), \
                patch("world.ask.fields.daily_share", return_value=0.5):
            trend = tools.run("long_term_trend", {"water": "Elliott Bay", "variable": "temp"})
            events = tools.run("find_events", {
                "water": "Elliott Bay", "variable": "temp", "year": 2015.0})
            link = tools.run("what_goes_together", {
                "water": "Elliott Bay", "variable": "temp", "other_variable": "salt"})
            for name, wrong in (
                ("long_term_trend", {"variable": "PH"}),
                ("find_events", {"variable": "temp", "year": 1999}),
                ("what_goes_together", {"variable": "temp", "other_variable": "temp"}),
            ):
                self.assertIn("error", tools.run(name, {"water": "Elliott Bay", **wrong}))
        self.assertRegex(trend["change_per_decade"], r"^\+(0\.9|1\.0)\d, 95% range \+0\.\d+ to \+1\.\d+$")
        self.assertIn("warmer", trend["verdict"])
        self.assertIn("50%", trend["note"])
        self.assertIn("warmed", trend["measured_over_a_century"])
        self.assertEqual((events["longest_first"][0]["from"], events["longest_first"][0]["days"]),
                         ("2015-09-28", 14))
        self.assertIn("2015: 14 days", events["event_days_a_year_most_first"])
        self.assertEqual(link["best_timing"],
                         "temp in Elliott Bay changes 5 days before salt in Elliott Bay")

    def test_everywhere_has_an_average_of_its_own(self):
        with patch("world.ask.ocean.daily_series",
                   return_value=(date(2013, 1, 1), {"all": [1.0, 3.0]})):
            result = tools.run("ocean_history", {
                "variable": "temp", "water": "everywhere", "group_by": "year"})
        self.assertEqual(result["surface_averages"][0]["mean"], 2)

    def test_ranks_waters(self):
        self.salt(1, self.plume())
        result = tools.run("rank_waters_now", {"variable": "salt", "within": "Puget Sound"})
        self.assertEqual([row.split(":")[0] for row in result["highest"]],
                         ["Central Puget Sound", "Elliott Bay"])

    def test_the_depth_of_a_water(self):
        depth = np.full((SIZE, SIZE), 10)
        depth[5, 3], depth[6, 20], depth[:2] = 100, 60, NO_DATA
        self.get(f"{BASE}/hypoxia/manifest.json", json={"depth": {
            "file": "depth.bin.gz", "encoding": {"min": 0, "max": 254, "scale": "linear"}}})
        self.get(f"{BASE}/hypoxia/depth.bin.gz", body=zipped(depth))
        found = tools.run("sea_floor", {"water": "Elliott Bay"})
        self.assertEqual(found["deepest"], "about 60 m (200 ft)")
        self.assertEqual(found["deepest_point"]["lat"], round(LAT[6], 4))
        self.assertGreater(found["percent_shallower_than_20_m"], 98)
        found = tools.run("sea_floor", {})
        self.assertEqual(found["deepest"], "about 100 m (330 ft)")
        self.assertEqual(found["deepest_waters"], ["Central Puget Sound: about 100 m (330 ft)",
                                                   "Elliott Bay: about 60 m (200 ft)"])
        scene = scenes.scene_of("bathymetry; Elliott Bay")
        self.assertEqual((scene["layer"], scene["deepest"]),
                         ("depth", [round(LAT[6], 4), round(LON[20], 4), 60]))

    def test_a_plume_is_the_fresh_patch_at_the_mouth_only(self):
        self.salt(1, self.plume())
        result = tools.run("river_plumes", {"water": "Elliott Bay"})
        [plume] = result["plumes"]
        self.assertEqual(plume["river"], "Test River")
        self.assertAlmostEqual(plume["area_km2"], 28 * 0.556 * 0.563, delta=1)
        self.assertEqual(plume["lies_to_the"], "west of the mouth")
        self.assertEqual(plume["mostly_in"], ["Elliott Bay"])
        self.assertAlmostEqual(plume["percent_of_the_water_covered"], 10.6, delta=0.1)
        self.assertEqual(result["freshest"]["value"], 15)
        self.assertEqual(result["percent_of_it_1_psu_saltier_than_typical"], 0)
        self.assertEqual(
            tools.run("river_plumes", {"water": "Central Puget Sound"})["plumes"], [])

    def test_no_plume_in_even_water(self):
        self.salt(1, np.full((SIZE, SIZE), 250))
        self.assertEqual(tools.run("river_plumes", {})["plumes"], [])

    def test_plumes_for_the_map(self):
        self.salt(1, self.plume())
        response = self.client.get("/api/ask/plumes")
        self.assertEqual(response.json()["at"], "2026-12-22T04:00:00+00:00")
        [plume] = response.json()["plumes"]
        self.assertIn("Duwamish River (Green River)", [r[0] for r in response.json()["rivers"]])
        [[ring]] = plume["outline"]["coordinates"]
        self.assertAlmostEqual(min(x for x, _ in ring), LON[-4] - 0.004, delta=0.002)
        self.assertAlmostEqual(max(y for _, y in ring), LAT[15] + 0.003, delta=0.002)
        self.assertEqual(ring[0], ring[-1])

    def test_outline_goes_inland_but_not_over_other_water(self):
        salt = np.full((SIZE, SIZE), 250)
        salt[2:16, -4:] = 150
        salt[:2] = NO_DATA
        self.salt(1, salt)
        [[ring]] = self.client.get("/api/ask/plumes").json()["plumes"][0]["outline"]["coordinates"]
        self.assertLess(min(y for _, y in ring), LAT[1])
        self.assertGreater(min(x for x, _ in ring), LON[-7])

    def test_map_says_when_the_forecast_cannot_be_read(self):
        self.assertEqual(self.client.get("/api/ask/plumes").status_code, 502)

    def test_monthly_record_reads_one_year_only(self):
        self.get(f"{BASE}/hypoxia/manifest.json", json={
            "oxygen": {"files": [f"{y}.gz" for y in range(2014, 2025)], "encoding": SALT}})
        months = np.stack([np.full(SIZE * SIZE, 10 * m) for m in range(1, 13)])
        self.get(f"{BASE}/hypoxia/2015.gz", body=zipped(months))
        result = tools.run("monthly_history",
                           {"what": "bottom_oxygen", "water": "Elliott Bay", "year": 2015})
        self.assertEqual(result["months"]["2015-03"], 3)

    def test_daily_series_undoes_the_deltas(self):
        self.get(f"{BASE}/surface/manifest.json", json={
            "start": "2013-01-01", "dayCount": 3,
            "variables": {"salt": {"encoding": SALT}},
            "series": {"blockSize": 8, "tileSize": 8, "path": "{var}/{ty}-{tx}", "delta": True}})
        self.get(f"{BASE}/surface/salt/0-0", body=zipped(np.tile([200, 10, 251], (64, 1))))
        first, values = fields.daily("salt", frozenset([number("Elliott Bay")]))
        self.assertEqual(first, date(2013, 1, 1))
        np.testing.assert_allclose(values, [20, 21, 20.5])

    def report(self):
        with patch("world.ask.tools.timezone.now", return_value=NOW), patch(
                "world.ask.tools.DriftForecast.objects.filter", return_value=[]):
            return tools.run("water_report", {"water": "Elliott Bay"})

    def test_report_from_the_digest(self):
        levels = [0, 1, 2, 1, 0, -1, 0, 1, 0]
        digest._of.cache_clear()
        self.addCleanup(digest._of.cache_clear)
        self.get(f"{BASE}/forecast/d/digest.json", json={"notable": [], "waters": {
            "Elliott Bay": {"days": {"salt": {"surface": [25, 26, 27]}},
                            "plumes": {"Test River": {"percent": [11, 5, 0], "salinity": 15}},
                            "sea_level_m": levels}}})
        report = self.report()
        self.assertEqual(
            report["forecast"]["daily_means_by_level"]["salt"]["surface"], [25, 26, 27])
        self.assertEqual([t["tide"] for t in report["tide"]["coming"]], ["high"])
        self.assertEqual(report["tide"]["now"], "rising (flood)")
        self.assertEqual(report["rivers_near"], [{"river": "Test River", "km_by_water": 0}])
        self.assertEqual(report["real_samples_2013_2023"]["measured_by"],
                         ["WA Department of Ecology"])
        self.assertIn("no archived forecast", report["drifters_next_24_hours"]["error"])

    def test_report_without_a_digest(self):
        digest._of.cache_clear()
        self.salt(1, np.full((SIZE, SIZE), 200))
        with patch("world.ask.tools.LIVE", [("salt", "surface")]):
            report = self.report()
        self.assertEqual(report["forecast"], {
            "only_now": {"salt at the surface, psu": 20},
            "river_plumes_percent_of_it_covered_now": "none"})
        self.assertIn("no tides", report["tide"]["error"])


class DataTests(SimpleTestCase):
    def test_every_cell_is_in_a_listed_water(self):
        self.assertEqual(model_cells().size, 1100 * 564)
        self.assertLessEqual(model_cells().max(), len(regions()))

    def test_waters_of_the_whole_coast(self):
        for name in ("Oregon shelf", "Open ocean off Washington", "Queen Charlotte Strait",
                     "Willapa Bay", "everywhere", "Salish Sea", "georgia"):
            self.assertTrue(any(map(tools._water(name)[1], regions())), name)

    def test_model_accuracy(self):
        areas = tools.run("model_accuracy", {"variable": "temp"})["areas"]
        self.assertGreater(areas["all waters"]["casts"], 1000)
        self.assertLess(areas["all waters"]["typical_error"], 3)
