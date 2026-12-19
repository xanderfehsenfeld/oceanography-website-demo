"""Tests for the sections step: line sampling, stations, layer depths, the
staggered velocity grid, chunk-wise reading and the two-byte encoding.
No network access.

Run from backend/:  uv run --group pipeline python -m unittest discover -s oceanpipe/tests
"""

import unittest

import numpy as np

from oceanpipe.sections import (
    LAYERS,
    NO_DATA_16,
    VARIABLES,
    Encoding16,
    along_section,
    build_section,
    chunk_groups,
    color_ranges,
    layer_depths,
    load_definitions,
    read_points,
    sample_line,
    shuffle16,
    unshuffle16,
)


class EncodingTests(unittest.TestCase):
    def test_round_trip_is_within_half_a_step(self):
        enc = VARIABLES["salt"][2]
        values = np.random.default_rng(1).uniform(0, 36, 20_000)
        step = (enc.max - enc.min) / (NO_DATA_16 - 1)
        self.assertLessEqual(np.abs(enc.decode(enc.encode(values)) - values).max(), step / 2 + 1e-9)

    def test_still_water_stays_exactly_still(self):
        enc = VARIABLES["along"][2]
        self.assertEqual(enc.decode(enc.encode(np.array([0.0])))[0], 0.0)
        # and the sign of even a weak flow survives
        decoded = enc.decode(enc.encode(np.array([-0.0001, 0.0001])))
        self.assertLess(decoded[0], 0)
        self.assertGreater(decoded[1], 0)

    def test_gaps_and_clipping(self):
        q = Encoding16(0.0, 10.0).encode(np.array([np.nan, -1.0, 99.0]))
        self.assertEqual(q.tolist(), [NO_DATA_16, 0, NO_DATA_16 - 1])
        self.assertTrue(np.isnan(Encoding16(0.0, 10.0).decode(q)[0]))

    def test_shuffle_puts_low_bytes_first_and_round_trips(self):
        q = np.array([0x0102, 0x0304, 0xFFFE], dtype="<u2")
        self.assertEqual(shuffle16(q), bytes([0x02, 0x04, 0xFE, 0x01, 0x03, 0xFF]))
        np.testing.assert_array_equal(unshuffle16(shuffle16(q)), q)


class LineTests(unittest.TestCase):
    def test_points_are_evenly_spaced_along_a_bent_line(self):
        # 10 km east along 47 N, then 5.2 km north
        top = 47 + 5200 / 110_540
        dlon = 10_000 / (111_320 * np.cos(np.radians((47 + 47 + top) / 3)))
        d, lon, lat, east, north = sample_line([[-123, 47], [-123 + dlon, 47], [-123 + dlon, top]])
        self.assertEqual(len(d), 16)
        np.testing.assert_allclose(np.diff(d), 1000)
        self.assertAlmostEqual(lon[10], -123 + dlon, places=4)
        self.assertAlmostEqual(lat[15], 47 + 5000 / 110_540, places=4)
        # heading east, then north; in between at the corner
        np.testing.assert_allclose([east[3], north[3]], [1, 0], atol=1e-9)
        np.testing.assert_allclose([east[14], north[14]], [0, 1], atol=1e-9)
        np.testing.assert_allclose([east[10], north[10]], [np.sqrt(0.5), np.sqrt(0.5)], atol=1e-3)
        np.testing.assert_allclose(np.hypot(east, north), 1)

    def grid(self):
        lat = 47 + np.arange(40) * 0.0045  # ~500 m
        lon = -123 + np.arange(60) * 0.02  # ~1.5 km: wider than the step
        mask = np.ones((40, 60), bool)
        h = np.tile(np.linspace(20, 200, 60), (40, 1))
        return lon, lat, mask, h

    def test_stations_are_distinct_water_cells_in_order(self):
        lon, lat, mask, h = self.grid()
        spec = {
            "id": "t",
            "label": "Test",
            "from": "a",
            "to": "b",
            "waypoints": [[-122.99, 47.05], [-122.2, 47.05]],
            "places": [{"name": "Middle", "lon": -122.6, "lat": 47.06}],
        }
        s = build_section(spec, lon, lat, mask, h)
        cells = list(zip(s.rows.tolist(), s.cols.tolist()))
        self.assertEqual(len(cells), len(set(cells)))
        self.assertTrue((np.diff(s.cols) == 1).all())  # no cell skipped or repeated
        self.assertTrue((np.diff(s.dist_km) > 0).all())
        np.testing.assert_allclose(s.h, h[s.rows, s.cols])
        # the place sits where the line passes it
        self.assertAlmostEqual(s.places[0]["km"], (0.39 * 111.32 * np.cos(np.radians(47.05))), delta=1.5)

    def test_a_line_over_land_is_refused(self):
        lon, lat, mask, h = self.grid()
        mask[:, 30] = False
        spec = {"id": "t", "label": "", "from": "", "to": "", "waypoints": [[-122.99, 47.05], [-122.2, 47.05]]}
        with self.assertRaisesRegex(ValueError, "crosses land"):
            build_section(spec, lon, lat, mask, h)

    def test_a_place_far_from_the_line_is_refused(self):
        lon, lat, mask, h = self.grid()
        spec = {
            "id": "t",
            "label": "",
            "from": "",
            "to": "",
            "waypoints": [[-122.99, 47.05], [-122.2, 47.05]],
            "places": [{"name": "Elsewhere", "lon": -122.6, "lat": 47.6}],
        }
        with self.assertRaisesRegex(ValueError, "Elsewhere"):
            build_section(spec, lon, lat, mask, h)

    def test_the_definitions_are_well_formed(self):
        specs = load_definitions()
        self.assertEqual([s["id"] for s in specs], ["salish", "hoodcanal", "shelf"])
        for spec in specs:
            self.assertGreaterEqual(len(spec["waypoints"]), 2)
            for lon, lat in spec["waypoints"]:
                self.assertTrue(-127 < lon < -122 and 44 < lat < 50, spec["id"])
            self.assertTrue(spec["label"] and spec["from"] and spec["to"])


class DepthTests(unittest.TestCase):
    s = (np.arange(LAYERS) + 0.5) / LAYERS - 1  # level centres, bottom -> surface

    def test_unstretched_levels_divide_the_water_evenly(self):
        # With Cs = s the formula reduces to z = zeta + (zeta + h) s
        d = layer_depths([100.0, 20.0], [0.0, 0.0], 10.0, self.s, self.s, 2)
        self.assertEqual(d.shape, (2, LAYERS))
        np.testing.assert_allclose(d[0], -100 * self.s)
        np.testing.assert_allclose(d[1], -20 * self.s)

    def test_levels_run_from_the_sea_floor_up_and_stay_in_the_water(self):
        cs = -(np.sinh(-4 * self.s) / np.sinh(4))  # surface-stretched, like the model's
        for transform in (1, 2):
            d = layer_depths([300.0, 15.0], [0.3, -0.2], 10.0, self.s, cs, transform)
            self.assertTrue((np.diff(d, axis=1) < 0).all())
            self.assertTrue((d > 0).all())
            self.assertTrue((d[0] < 300.3).all() and (d[1] < 14.8).all())
        # stretching crowds the levels towards the surface in deep water
        d = layer_depths([300.0], [0.0], 10.0, self.s, cs, 2)[0]
        self.assertLess(d[-1], 1.0)
        self.assertGreater(d[0] - d[1], 5 * (d[-2] - d[-1]))

    def test_a_raised_sea_surface_stretches_the_column(self):
        still = layer_depths([50.0], [0.0], 10.0, self.s, self.s, 2)
        raised = layer_depths([50.0], [1.0], 10.0, self.s, self.s, 2)
        np.testing.assert_allclose(raised, still * 51 / 50)

    def test_the_two_formulas_differ_and_others_are_refused(self):
        cs = self.s**3
        a = layer_depths([80.0], [0.0], 10.0, self.s, cs, 1)
        b = layer_depths([80.0], [0.0], 10.0, self.s, cs, 2)
        self.assertGreater(np.abs(a - b).max(), 0.1)
        with self.assertRaises(ValueError):
            layer_depths([80.0], [0.0], 10.0, self.s, cs, 3)


class VelocityTests(unittest.TestCase):
    def test_faces_are_averaged_then_projected_on_the_line(self):
        one = np.ones((1, 2))
        # 0.1 and 0.3 m/s on the west and east faces, 0.2 on both others
        args = (0.1 * one, 0.3 * one, 0.2 * one, 0.2 * one)
        np.testing.assert_allclose(along_section(*args, np.array([1.0]), np.array([0.0])), 0.2)
        np.testing.assert_allclose(along_section(*args, np.array([0.0]), np.array([-1.0])), -0.2)
        np.testing.assert_allclose(along_section(*args, np.array([0.6]), np.array([0.8])), 0.28)

    def test_a_face_against_land_carries_no_flow(self):
        one = np.ones((1, 1))
        got = along_section(np.nan * one, 0.4 * one, 0 * one, 0 * one, np.array([1.0]), np.array([0.0]))
        np.testing.assert_allclose(got, 0.2)


class FakeDataset:
    """Enough of an h5py dataset for read_points: (time, s, eta, xi)."""

    def __init__(self, array, chunks):
        self.array, self.chunks, self.shape = array, chunks, array.shape
        self.reads = 0

    def __getitem__(self, key):
        self.reads += 1
        return self.array[key]


class ReadingTests(unittest.TestCase):
    def test_points_come_back_in_order_with_one_read_per_chunk(self):
        rng = np.random.default_rng(3)
        array = rng.normal(size=(1, 4, 20, 30)).astype(np.float32)
        array[0, :, 5, 5] = 1e20  # land
        data = FakeDataset(array, (1, 2, 10, 15))
        rows = np.array([2, 12, 5, 19, 3, 9, 10])
        cols = np.array([1, 2, 5, 29, 16, 14, 15])
        got = read_points(data, rows, cols)
        self.assertEqual(got.shape, (7, 4))
        self.assertTrue(np.isnan(got[2]).all())
        keep = [0, 1, 3, 4, 5, 6]
        np.testing.assert_array_equal(got[keep], array[0][:, rows[keep], cols[keep]].T)
        self.assertEqual(data.reads, 4)  # the points lie in all four chunks

    def test_groups_never_span_a_chunk(self):
        rows = np.array([0, 9, 10, 19])
        cols = np.array([14, 0, 15, 29])
        for rs, cs, idx in chunk_groups(rows, cols, (10, 15)):
            self.assertEqual(rs.start // 10, (rs.stop - 1) // 10)
            self.assertEqual(cs.start // 15, (cs.stop - 1) // 15)
        self.assertEqual(sorted(np.concatenate([g[2] for g in chunk_groups(rows, cols, (10, 15))]).tolist()), [0, 1, 2, 3])


class RangeTests(unittest.TestCase):
    def test_ranges_cover_the_bulk_of_the_values_and_anomalies(self):
        rng = np.random.default_rng(4)
        clim = 10 + rng.normal(size=(12, 5, LAYERS))
        monthly = np.tile(clim, (3, 1, 1)) + rng.normal(scale=0.3, size=(36, 5, LAYERS))
        (lo, hi), anomaly = color_ranges(monthly, clim, 0.5)
        self.assertEqual((lo % 0.5, hi % 0.5, anomaly % 0.5), (0, 0, 0))
        self.assertLess(lo, 8.5)
        self.assertGreater(hi, 11.5)
        self.assertTrue(0.5 <= anomaly <= 1.0)


if __name__ == "__main__":
    unittest.main()
