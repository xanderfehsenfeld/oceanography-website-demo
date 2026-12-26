"""Tests for the forecast step: which forecast to take, which frames each
region gets, how values are cleaned and quantized, and the files the site
reads (lib/ocean/forecast.ts). No network access.

Run from backend/:  uv run --group pipeline python -m unittest discover -s oceanpipe/tests
"""

import datetime as dt
import gzip
import json
import tempfile
import unittest
from pathlib import Path

import numpy as np

from oceanpipe.common import NO_DATA, Grid
from oceanpipe.forecast import (
    REGIONS_,
    DEPTH,
    VARIABLES,
    between_jobs,
    clean,
    colour_range,
    frame_path,
    jobs_for,
    nearest_water,
    newest_complete,
    prune,
    section_levels,
    write_latest,
)


def small_grid() -> Grid:
    lat = np.array([47.0, 47.1, 47.2])
    lon = np.array([-123.0, -122.9, -122.8, -122.7])
    water = np.array([[1, 1, 0, 0], [1, 1, 1, 0], [0, 1, 1, 1]], bool)
    return Grid((3, 4), 0, 0, lat, lon, np.full((3, 4), 50, np.float32), water)


class NewestForecastTests(unittest.TestCase):
    def test_takes_today_when_every_file_is_done(self):
        today = dt.date(2026, 12, 21)
        done = lambda date, name: True  # noqa: E731
        self.assertEqual(newest_complete(today, ["surface.nc"], done=done), today)

    def test_steps_back_while_todays_files_are_still_uploading(self):
        today = dt.date(2026, 12, 21)
        # layers2 (the nested model) is uploaded hours after the rest
        done = lambda date, name: date < today or name != "layers2.nc"  # noqa: E731
        self.assertEqual(
            newest_complete(today, ["surface.nc", "layers2.nc"], done=done),
            dt.date(2026, 12, 20),
        )

    def test_none_when_nothing_recent_is_complete(self):
        done = lambda date, name: False  # noqa: E731
        self.assertIsNone(newest_complete(dt.date(2026, 12, 21), ["surface.nc"], done=done))


class JobTests(unittest.TestCase):
    def test_hourly_surface_comes_from_surface_nc_and_the_rest_from_layers(self):
        jobs = {(v, l): (f, d) for v, l, f, d in jobs_for(REGIONS_["full"], list(VARIABLES))}
        self.assertEqual(jobs[("salt", "surface")], ("surface.nc", "salt"))
        self.assertEqual(jobs[("zeta", "surface")], ("surface.nc", "zeta"))
        self.assertEqual(jobs[("salt", "bottom")], ("layers.nc", "salt_bottom"))
        self.assertEqual(jobs[("ARAG", "surface")], ("layers.nc", "ARAG_surface"))
        # sea level is only at the surface
        self.assertNotIn(("zeta", "bottom"), jobs)
        # one source for each variable and level
        self.assertEqual(len(jobs), len(jobs_for(REGIONS_["full"], list(VARIABLES))))

    def test_the_nested_model_has_layers_only(self):
        jobs = jobs_for(REGIONS_["wgh"], list(VARIABLES))
        self.assertTrue(all(f == "layers2.nc" for _, _, f, _ in jobs))
        self.assertNotIn("zeta", {v for v, *_ in jobs})
        self.assertIn(("temp", "surface", "layers2.nc", "temp_surface"), jobs)

    def test_the_cross_sections_get_every_depth_from_the_surface_down(self):
        self.assertEqual(
            section_levels(REGIONS_["full"]),
            ["surface", "10", "20", "30", "50", "100", "500", "1000", "1500", "2000", "2500", "bottom"],
        )
        self.assertEqual(section_levels(REGIONS_["wgh"]), ["surface", "10", "20", "30", "50", "bottom"])

    def test_no_frame_is_written_twice_and_sea_level_has_no_depths(self):
        for region in REGIONS_.values():
            mapped = {(v, l) for v, l, *_ in jobs_for(region, list(VARIABLES))}
            between = between_jobs(region, list(VARIABLES))
            self.assertFalse(mapped & set(between))
            self.assertNotIn("zeta", {v for v, _ in between})

    def test_the_sea_floor_keeps_its_centimetres(self):
        depth = np.array([4.37, 212.9, 2811.0, np.nan])
        back = DEPTH.decode(DEPTH.encode(depth))
        np.testing.assert_allclose(back[:3], depth[:3], atol=0.04)
        self.assertTrue(np.isnan(back[3]))


class ValueTests(unittest.TestCase):
    def test_land_and_fill_values_become_nan(self):
        grid = small_grid()
        raw = np.full(grid.shape, 1.5, np.float32)
        raw[1, 0] = 1e37  # fill value
        raw[0, 1] = np.nan
        out = clean(raw, grid.water)
        self.assertTrue(np.isnan(out[0, 2]))  # land, though it had a value
        self.assertTrue(np.isnan(out[1, 0]))
        self.assertTrue(np.isnan(out[0, 1]))
        self.assertEqual(out[2, 3], 1.5)

    def test_sea_level_on_land_is_masked(self):
        # zeta has no fill value: the model writes -3.5 on land
        grid = small_grid()
        raw = np.where(grid.water, 0.4, -3.5).astype(np.float32)
        out = clean(raw, grid.water)
        self.assertTrue(np.all(np.isnan(out[~grid.water])))
        self.assertTrue(np.all(out[grid.water] == np.float32(0.4)))

    def test_new_variables_round_trip_through_a_byte(self):
        for var, x, tol in [("zeta", -1.23, 0.016), ("PH", 7.81, 0.004), ("ARAG", 0.93, 0.007)]:
            enc = VARIABLES[var]
            q = enc.encode(np.array([x, np.nan]))
            self.assertEqual(q[1], NO_DATA)
            self.assertAlmostEqual(float(enc.decode(q)[0]), x, delta=tol, msg=var)

    def test_colour_range_is_the_middle_of_the_values(self):
        rng = np.random.default_rng(0)
        frames = [rng.uniform(0, 100, (140, 140)).astype(np.float32) for _ in range(3)]
        lo, hi = colour_range(frames, "temp")
        self.assertAlmostEqual(lo, 2, delta=1.5)
        self.assertAlmostEqual(hi, 98, delta=1.5)

    def test_sea_level_range_is_centred_on_zero(self):
        frames = [np.linspace(-1, 2, 10_000, dtype=np.float32).reshape(100, 100)]
        lo, hi = colour_range(frames, "zeta")
        self.assertAlmostEqual(lo, -hi)
        self.assertGreater(hi, 1.8)

    def test_no_range_without_water(self):
        self.assertIsNone(colour_range([np.full((20, 20), np.nan, np.float32)], "temp"))

    def test_nearest_water_skips_land(self):
        grid = small_grid()
        # nearest cell is (0, 2), which is land; (1, 2) is the nearest water
        self.assertEqual(nearest_water(grid, 47.04, -122.8), (1, 2))


class FileTests(unittest.TestCase):
    def test_frame_paths_match_the_manifest_pattern(self):
        out = Path("/x")
        p = frame_path(out, "wgh", "ARAG", "bottom", 3)
        self.assertEqual(p, Path("/x/wgh/ARAG/bottom/03.bin.gz"))
        pattern = "{region}/{var}/{level}/{step}.bin.gz"
        self.assertEqual(
            str(p.relative_to(out)),
            pattern.format(region="wgh", var="ARAG", level="bottom", step="03"),
        )

    def test_latest_points_at_the_manifest(self):
        with tempfile.TemporaryDirectory() as d:
            write_latest(Path(d), dt.date(2026, 12, 21))
            latest = json.loads((Path(d) / "latest.json").read_text())
            self.assertEqual(latest, {"date": "2026-12-21", "manifest": "2026-12-21/manifest.json"})

    def test_prune_keeps_recent_forecasts_and_other_files(self):
        with tempfile.TemporaryDirectory() as d:
            out = Path(d)
            for name in ["2026-12-15", "2026-12-18", "2026-12-20", "2026-12-21"]:
                (out / name).mkdir()
            (out / "latest.json").write_text("{}")
            removed = prune(out, keep=3, newest=dt.date(2026, 12, 21))
            self.assertEqual(removed, ["2026-12-15", "2026-12-18"])
            self.assertEqual(
                sorted(p.name for p in out.iterdir()), ["2026-12-20", "2026-12-21", "latest.json"]
            )

    def test_a_frame_is_one_gzipped_byte_per_cell(self):
        from oceanpipe.common import write_gz

        grid = small_grid()
        values = clean(np.full(grid.shape, 10.0, np.float32), grid.water)
        with tempfile.TemporaryDirectory() as d:
            p = frame_path(Path(d), "full", "temp", "surface", 0)
            write_gz(p, VARIABLES["temp"].encode(values).tobytes())
            data = np.frombuffer(gzip.decompress(p.read_bytes()), np.uint8)
        self.assertEqual(data.size, grid.water.size)
        self.assertTrue(np.all(data[~grid.water.ravel()] == NO_DATA))


if __name__ == "__main__":
    unittest.main()
