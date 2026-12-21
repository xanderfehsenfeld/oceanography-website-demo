"""Tests for the hypoxia step: units, quantization that respects the
thresholds, areas, and the Hood Canal outline. No network access.

Run from backend/:  uv run --group pipeline python -m unittest discover -s oceanpipe/tests
"""

import unittest

import numpy as np

from oceanpipe.common import NO_DATA, Grid
from oceanpipe.hypoxia import (
    OXYGEN,
    STEP,
    THRESHOLDS,
    low_oxygen_areas,
    mg_per_litre_factor,
    quantize,
)
from oceanpipe.regions import HOOD_CANAL, hypoxia_regions, points_in_polygon, region_masks


class UnitsTests(unittest.TestCase):
    def test_mmol_per_m3_becomes_mg_per_litre(self):
        factor = mg_per_litre_factor("millimole_oxygen meter-3")
        # 62.5 mmol/m3 is the usual definition of hypoxia, 2 mg/L
        self.assertAlmostEqual(62.5 * factor, 2.0, places=3)

    def test_other_units_are_refused(self):
        for units in ("mg/L", "micromole kg-1", "", "millimole"):
            with self.assertRaises(ValueError):
                mg_per_litre_factor(units)


class QuantizeTests(unittest.TestCase):
    def test_round_trip_is_within_half_a_step(self):
        values = np.random.default_rng(1).uniform(0, 12.7, 20_000).astype(np.float32)
        decoded = OXYGEN.decode(quantize(values))
        self.assertLessEqual(np.abs(decoded - values).max(), STEP / 2 + 1e-6)

    def test_matches_the_shared_encoding_away_from_bin_edges(self):
        centres = (np.arange(255) + 0.5) * STEP
        np.testing.assert_array_equal(quantize(centres), OXYGEN.encode(centres))
        np.testing.assert_array_equal(quantize(centres), np.arange(255))

    def test_no_cell_changes_sides_of_a_threshold(self):
        # Values on and right beside each threshold, as float32 like the model's
        near = [np.nextafter(np.float32(t), np.float32(d)) for t in THRESHOLDS for d in (-99, 99)]
        values = np.array([*near, *THRESHOLDS, 0.0, 1.999, 2.001, 4.9999, 12.0], dtype=np.float32)
        decoded = OXYGEN.decode(quantize(values))
        for t in THRESHOLDS:
            np.testing.assert_array_equal(decoded < t, values < t)

    def test_land_negative_and_too_large(self):
        q = quantize(np.array([np.nan, -0.2, 99.0], dtype=np.float32))
        self.assertEqual(q.tolist(), [NO_DATA, 0, 254])


class AreaTests(unittest.TestCase):
    def test_areas_use_each_cell_s_own_area_and_region(self):
        oxygen = np.array([[1.0, 2.5, 4.0], [6.0, np.nan, 1.5]], dtype=np.float32)
        cell_km2 = np.array([[1.0, 2.0, 4.0], [8.0, 16.0, 32.0]])
        water = np.isfinite(oxygen)
        masks = {"all": water, "east": water & np.array([[False, False, True]] * 2)}
        areas = low_oxygen_areas(oxygen, cell_km2, masks)
        self.assertEqual(areas["all"], {"2": 33.0, "3": 35.0, "5": 39.0})
        self.assertEqual(areas["east"], {"2": 32.0, "3": 32.0, "5": 36.0})

    def test_areas_from_written_bytes_equal_areas_from_the_model_values(self):
        rng = np.random.default_rng(2)
        oxygen = rng.uniform(-0.1, 9, (40, 30)).astype(np.float32)
        # put plenty of cells right at the thresholds, where rounding would bite
        oxygen[rng.integers(0, 40, 200), rng.integers(0, 30, 200)] = rng.choice(THRESHOLDS, 200)
        oxygen[rng.random(oxygen.shape) < 0.2] = np.nan
        cell_km2 = rng.uniform(0.2, 3.7, oxygen.shape)
        masks = {"all": np.isfinite(oxygen)}
        written = OXYGEN.decode(quantize(oxygen))
        self.assertEqual(low_oxygen_areas(written, cell_km2, masks), low_oxygen_areas(oxygen, cell_km2, masks))


class RegionTests(unittest.TestCase):
    def test_point_in_polygon(self):
        square = [[0, 0], [2, 0], [2, 2], [0, 2]]
        x = np.array([1.0, 3.0, -1.0, 1.0])
        y = np.array([1.0, 1.0, 1.0, 2.5])
        self.assertEqual(points_in_polygon(x, y, square).tolist(), [True, False, False, False])

    def test_hood_canal_outline_holds_the_canal_and_not_its_neighbours(self):
        inside = {"mid canal": (-122.95, 47.60), "Lynch Cove": (-122.93, 47.40), "Dabob Bay": (-122.83, 47.80)}
        outside = {
            "Dyes Inlet": (-122.68, 47.60),
            "Liberty Bay": (-122.63, 47.72),
            "Case Inlet": (-122.82, 47.35),
            "main basin": (-122.45, 47.60),
            "Admiralty Inlet": (-122.65, 48.00),
        }
        for name, (lon, lat) in {**inside, **outside}.items():
            hit = bool(points_in_polygon(np.array(lon), np.array(lat), HOOD_CANAL["polygon"]))
            self.assertEqual(hit, name in inside, name)

    def test_masks_for_box_polygon_and_depth_limits(self):
        lat = np.linspace(44.5, 50.0, 221)
        lon = np.linspace(-126.0, -122.0, 161)
        depth = np.full((221, 161), 100.0, np.float32)
        grid = Grid((221, 161), 0, 0, lat, lon, depth, np.ones((221, 161), bool))
        regions = hypoxia_regions()
        self.assertEqual([r["id"] for r in regions], ["all", "shelf", "hoodcanal", "pugetsound", "georgia"])
        masks = region_masks(grid, regions)
        self.assertTrue(masks["all"].all())
        # Hood Canal lies inside the Puget Sound box and nowhere near the others
        self.assertTrue(masks["hoodcanal"].any())
        self.assertFalse((masks["hoodcanal"] & ~masks["pugetsound"]).any())
        self.assertFalse((masks["hoodcanal"] & (masks["shelf"] | masks["georgia"])).any())


if __name__ == "__main__":
    unittest.main()
