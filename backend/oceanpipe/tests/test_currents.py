"""Tests for the currents step: face-to-centre averaging, the square-root
byte scale the site's reader mirrors (lib/ocean/currents.ts), and the frame
layout. No network access.

Run from backend/:  uv run --group pipeline python -m unittest discover -s oceanpipe/tests
"""

import unittest

import numpy as np

from oceanpipe.common import NO_DATA
from oceanpipe.currents import MAX_SPEED, ZERO, centre_velocity, decode, encode, frame_bytes, step_at

NAN = np.nan


class CentreTests(unittest.TestCase):
    def test_centre_is_the_mean_of_the_two_faces(self):
        # 2 rows x 3 columns of cells: u has 2 faces per row, v one row of 3
        u = np.array([[0.2, 0.4], [-0.1, 0.3]])
        v = np.array([[0.6, -0.2, 0.0]])
        east, north = centre_velocity(u, v, np.ones((2, 3), bool))
        # the outside of the grid counts as no flow
        np.testing.assert_allclose(east, [[0.1, 0.3, 0.2], [-0.05, 0.1, 0.15]])
        np.testing.assert_allclose(north, [[0.3, -0.1, 0.0], [0.3, -0.1, 0.0]])

    def test_a_land_face_carries_no_flow_and_land_cells_are_nan(self):
        u = np.array([[NAN, 0.4]])  # the face between cells 0 and 1 is land
        v = np.empty((0, 3))
        water = np.array([[False, True, True]])
        east, north = centre_velocity(u, v, water)
        self.assertTrue(np.isnan(east[0, 0]) and np.isnan(north[0, 0]))
        np.testing.assert_allclose(east[0, 1:], [0.2, 0.2])
        np.testing.assert_allclose(north[0, 1:], [0.0, 0.0])

    def test_east_is_positive_towards_higher_columns_and_north_towards_higher_rows(self):
        # Flow through the faces on the east and north sides of the middle cell
        u = np.zeros((3, 2))
        u[1, 1] = 1.0
        v = np.zeros((2, 3))
        v[1, 1] = 1.0
        east, north = centre_velocity(u, v, np.ones((3, 3), bool))
        self.assertEqual(east[1, 1], 0.5)
        self.assertEqual(east[1, 2], 0.5)
        self.assertEqual(north[1, 1], 0.5)
        self.assertEqual(north[2, 1], 0.5)
        self.assertEqual(east[1, 0], 0.0)
        self.assertEqual(north[0, 1], 0.0)


class EncodingTests(unittest.TestCase):
    def test_zero_is_exact_and_signs_survive(self):
        values = np.array([0.0, 1e-4, -1e-4, 0.03, -0.03, 1.2, -1.2])
        q = encode(values)
        self.assertEqual(q[0], ZERO)
        self.assertEqual(decode(q)[0], 0.0)
        # 0.1 mm/s is below the first step and rounds to nothing
        np.testing.assert_array_equal(np.sign(decode(q)[3:]), np.sign(values[3:]))

    def test_round_trip_is_within_half_a_step(self):
        values = np.random.default_rng(3).uniform(-MAX_SPEED, MAX_SPEED, 50_000)
        error = np.abs(decode(encode(values)) - values)
        self.assertLessEqual((error / step_at(values)).max(), 0.5 + 1e-9)

    def test_slow_currents_keep_their_direction(self):
        # A 3 cm/s current in any direction comes back within a few degrees
        angles = np.radians(np.arange(0, 360, 7))
        east, north = 0.03 * np.sin(angles), 0.03 * np.cos(angles)
        got = np.arctan2(decode(encode(east)), decode(encode(north)))
        turned = np.degrees(np.abs((got - angles + np.pi) % (2 * np.pi) - np.pi))
        self.assertLess(turned.max(), 6)

    def test_land_and_clipping(self):
        q = encode(np.array([NAN, 99.0, -99.0]))
        self.assertEqual(q.tolist(), [NO_DATA, 254, 0])
        np.testing.assert_allclose(decode(q)[1:], [MAX_SPEED, -MAX_SPEED])
        self.assertTrue(np.isnan(decode(q)[0]))

    def test_a_frame_is_all_of_east_then_all_of_north(self):
        east = np.array([[0.0, 0.5], [NAN, -0.5]])
        north = np.array([[1.0, 0.0], [NAN, 0.25]])
        data = np.frombuffer(frame_bytes(east, north), np.uint8)
        self.assertEqual(len(data), 8)
        np.testing.assert_array_equal(data[:4], encode(east).ravel())
        np.testing.assert_array_equal(data[4:], encode(north).ravel())
        self.assertEqual(data[2], NO_DATA)
        self.assertEqual(data[6], NO_DATA)


if __name__ == "__main__":
    unittest.main()
