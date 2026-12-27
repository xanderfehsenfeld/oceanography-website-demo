import gzip
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime, timedelta
from time import sleep
from unittest.mock import patch

import numpy as np
import responses
from django.test import SimpleTestCase

from world.ask import digest, fields, ocean, outlines, plumes, scenes, tools
from world.ask.ocean import BASE, NO_DATA
from world.ask.regions import model_cells, regions
from world.ask.unmarked import Unmarked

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
                patch("world.ask.digest.read", return_value={"waters": {"Elliott Bay": report}}):
            result = tools.run("how_usual", {
                "water": "Elliott Bay", "variable": "salt", "below": 15})
        # Nothing of July; both ends of the year
        self.assertEqual(result["lowest_and_highest"], [10, 20])
        self.assertEqual(result["percent_of_the_record_below_15"], 25)
        self.assertEqual(result["years_with_any_below_15"], [2014])
        self.assertIn("fresher than 80% of days",
                      result["forecast_each_day_against_the_record"][0])

    def test_ranks_waters(self):
        self.salt(1, self.plume())
        result = tools.run("rank_waters_now", {"variable": "salt", "within": "Puget Sound"})
        self.assertEqual([row.split(":")[0] for row in result["highest"]],
                         ["Central Puget Sound", "Elliott Bay"])
        # The very lowest is lower than any water's average
        self.assertLess(result["lowest_spot"]["value"],
                        float(result["highest"][-1].split(": ")[1]))

    def test_tools_side_by_side_look_once_for_the_latest(self):
        def slowly(_):
            sleep(0.05)
            return {"manifest": "d/manifest.json"}

        with patch("world.ask.fields.fetch_json", side_effect=slowly) as look, \
                ThreadPoolExecutor(8) as pool:
            found = [later.result() for later in [pool.submit(fields.latest) for _ in range(8)]]
        self.assertEqual({manifest["date"] for manifest in found}, {"d"})
        look.assert_called_once()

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

    def test_the_grid_of_a_water(self):
        for name in ("grid", "mesh", "Grid lines"):
            scene = scenes.scene_of(f"{name}; Elliott Bay")
            self.assertEqual((scene["layer"], scene["cells"]["count"]), ("grid", 22 * 12))
            self.assertNotIn("from", scene)
        # 556 m by about 563 m
        least, most = scene["cells"]["across"]
        self.assertTrue(555 < least <= most < 565, (least, most))
        self.assertEqual(scenes.scene_of("grid; Everywhere")["cells"]["count"], 22 * 24)
        self.assertEqual(scenes.scene_of("grid")["water"], "Everywhere")
        # Too small for the grid: the lines go past it
        self.assertEqual(scenes.scene_of("grid; Hood Canal")["cells"], {"count": 0, "across": None})

    def test_an_answer_that_speaks_of_the_grid_shows_it(self):
        def marked(text, waters=()):
            found = [*(unmarked := Unmarked([], {}, list(waters))).feed(text), *unmarked.finish()]
            return ("".join(e.get("text", "") for e in found),
                    [(e["scene"]["layer"], e["scene"]["water"]) for e in found if "scene" in e])

        # Once, and over the whole region when no water is meant
        text, found = marked("It solves equations on a grid of uneven cells. The grid is finest here.")
        self.assertEqual(text, "It solves equations on a [grid of uneven cells](#1). "
                               "The grid is finest here.")
        self.assertEqual(found, [("grid", "Everywhere")])
        self.assertEqual(marked("In Hood Canal the model's cells are small.", ["Elliott Bay"])[1],
                         [("grid", "Elliott Bay")])
        # As it says it itself
        for text, phrase in (
            ("The model splits the water into boxes, each cut into 30 layers.",
             "splits the water into boxes"),
            ("It uses cells about 500 metres across.", "cells about 500 metres across")):
            self.assertIn(f"[{phrase}](#1)", marked(text)[0])
        for other in ("Plankton cells are small.", "General knowledge: a grid is a net."):
            self.assertEqual(marked(other), (other, []))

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

    def test_what_the_pipeline_has_not_written_is_an_error(self):
        digest._of.cache_clear()
        self.addCleanup(digest._of.cache_clear)
        path = f"{BASE}/forecast/d/digest.json"
        self.get(path, status=404)
        self.assertEqual(self.report(), {"error": "the data could not be read just now"})
        self.get(path, json={"notable": [], "waters": {}})
        self.assertIn("pipeline has to run again", self.report()["error"])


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
