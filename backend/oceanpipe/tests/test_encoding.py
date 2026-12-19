"""Tests for the parts of the pipeline that the site's readers mirror
(lib/ocean/encoding.ts, lib/ocean/bytes.ts). No network access.

Run from backend/:  uv run --group pipeline python -m unittest discover -s oceanpipe/tests
"""

import unittest
import zlib

import numpy as np

from oceanpipe.common import NO_DATA, Encoding
from oceanpipe.surface import block_means, decode_chunk, delta_decode, delta_encode


class EncodingTests(unittest.TestCase):
    def test_linear_round_trip_is_within_half_a_step(self):
        enc = Encoding(min=-1.0, max=25.0)
        values = np.linspace(-1, 25, 1000, dtype=np.float32)
        decoded = enc.decode(enc.encode(values))
        step = 26 / 254
        self.assertLessEqual(np.abs(decoded - values).max(), step / 2 + 1e-6)

    def test_log_scale_round_trip(self):
        enc = Encoding(min=0.0, max=35.0, scale="log1p")
        values = np.array([0.0, 0.1, 1.0, 10.0, 35.0])
        decoded = enc.decode(enc.encode(values))
        np.testing.assert_allclose(decoded, values, rtol=0.03, atol=0.01)

    def test_no_data_and_clipping(self):
        enc = Encoding(min=0.0, max=10.0)
        q = enc.encode(np.array([np.nan, -5.0, 50.0]))
        self.assertEqual(q.tolist(), [NO_DATA, 0, 254])
        self.assertTrue(np.isnan(enc.decode(q)[0]))


class SurfaceTests(unittest.TestCase):
    def test_decode_chunk_undoes_shuffle_and_deflate(self):
        field = np.arange(12, dtype="<f4").reshape(3, 4) * 1.5
        # HDF5's shuffle filter: byte 0 of every value, then byte 1, ...
        shuffled = field.view(np.uint8).reshape(-1, 4).T.tobytes()
        raw = zlib.compress(shuffled)
        np.testing.assert_array_equal(decode_chunk(raw, (3, 4)), field)

    def test_delta_encoding_round_trip(self):
        series = np.array([[3, 250, 4, 4, 0], [255, 255, 1, 0, 9]], dtype=np.uint8)
        np.testing.assert_array_equal(delta_decode(delta_encode(series)), series)

    def test_block_means_ignore_land(self):
        field = np.array(
            [[1.0, 3.0, np.nan, np.nan], [5.0, 7.0, np.nan, np.nan]], dtype=np.float32
        )
        means = block_means(field, 2)
        self.assertEqual(means.shape, (1, 2))
        self.assertAlmostEqual(float(means[0, 0]), 4.0)
        self.assertTrue(np.isnan(means[0, 1]))


if __name__ == "__main__":
    unittest.main()
