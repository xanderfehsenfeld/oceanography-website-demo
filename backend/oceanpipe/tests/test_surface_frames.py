"""Tests for the playback frames step: the calendar, the half-resolution
bytes and the month file layout that the site's reader mirrors
(lib/ocean/surface-frames.ts). No network access.

Run from backend/:  uv run --group pipeline python -m unittest discover -s oceanpipe/tests
"""

import datetime as dt
import gzip
import tempfile
import unittest
from pathlib import Path

import numpy as np

from oceanpipe.common import NO_DATA, Encoding, write_gz
from oceanpipe.surface import VARIABLES
from oceanpipe.surface_frames import (
    _select,
    delta_frames,
    half_resolution,
    month_bytes,
    month_path,
    month_table,
    read_month,
    undelta_frames,
    write_manifest,
)

NAN = np.nan


class MonthTableTests(unittest.TestCase):
    def test_months_follow_the_calendar_and_cover_every_day(self):
        months = month_table(dt.date(2013, 1, 1), 4383)  # 2013-2024
        self.assertEqual(len(months), 144)
        self.assertEqual(months[0], {"id": "2013-01", "day": 0, "days": 31})
        self.assertEqual(months[1], {"id": "2013-02", "day": 31, "days": 28})
        self.assertEqual(months[-1]["id"], "2024-12")
        leap = next(m for m in months if m["id"] == "2016-02")
        self.assertEqual(leap["days"], 29)
        self.assertEqual(sum(m["days"] for m in months), 4383)
        for a, b in zip(months, months[1:]):
            self.assertEqual(a["day"] + a["days"], b["day"])

    def test_a_record_can_start_and_end_inside_a_month(self):
        months = month_table(dt.date(2020, 12, 30), 5)
        self.assertEqual(
            months,
            [{"id": "2020-12", "day": 0, "days": 2}, {"id": "2021-01", "day": 2, "days": 3}],
        )

    def test_selecting_one_month_or_a_range(self):
        months = month_table(dt.date(2013, 1, 1), 4383)
        self.assertEqual([m["id"] for m in _select(months, "2015-08")], ["2015-08"])
        self.assertEqual(len(_select(months, "2015-01:2015-12")), 12)
        self.assertEqual(len(_select(months, None)), 144)


class HalfResolutionTests(unittest.TestCase):
    def test_a_coarse_cell_is_the_mean_of_its_water_cells(self):
        enc = Encoding(min=0.0, max=25.4)  # 0.1 a step
        field = np.array(
            [
                [10.0, 12.0, NAN, NAN, 3.0],
                [14.0, 16.0, NAN, 20.0, NAN],
                [NAN, NAN, 5.0, 5.0, NAN],
            ],
            dtype=np.float32,
        )
        q = half_resolution(field, enc)
        # odd sizes are padded with land
        self.assertEqual(q.shape, (2, 3))
        self.assertEqual(q.dtype, np.uint8)
        self.assertEqual(q.tolist(), [[130, 200, 30], [NO_DATA, 50, NO_DATA]])


class MonthFileTests(unittest.TestCase):
    def frames(self) -> np.ndarray:
        rng = np.random.default_rng(1)
        frames = rng.integers(0, 255, (5, 3, 4), dtype=np.uint8)
        frames[:, 0, 0] = NO_DATA  # land stays land
        frames[1, 1, 1], frames[2, 1, 1] = 250, 3  # a change that wraps
        return frames

    def test_delta_round_trip(self):
        frames = self.frames()
        deltas = delta_frames(frames)
        np.testing.assert_array_equal(deltas[0], frames[0])
        self.assertEqual(deltas[2, 1, 1], (3 - 250) % 256)
        self.assertTrue((deltas[1:, 0, 0] == 0).all())
        np.testing.assert_array_equal(undelta_frames(deltas), frames)

    def test_layout_is_day_major_first_day_then_changes(self):
        frames = self.frames()
        data = np.frombuffer(month_bytes(frames), np.uint8)
        cells = 12
        self.assertEqual(data.size, 5 * cells)
        np.testing.assert_array_equal(data[:cells], frames[0].reshape(-1))
        # what lib/ocean/surface-frames.ts does: add the day before, mod 256
        day1 = (data[:cells].astype(int) + data[cells : 2 * cells]) & 0xFF
        np.testing.assert_array_equal(day1, frames[1].reshape(-1))

    def test_written_file_reads_back(self):
        frames = self.frames()
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "temp" / "2015-08.bin.gz"
            write_gz(path, month_bytes(frames))
            self.assertEqual(path.read_bytes()[:2], b"\x1f\x8b")
            np.testing.assert_array_equal(read_month(path, (3, 4)), frames)


class ManifestTests(unittest.TestCase):
    surface = {"model": "cas7_t0_x4b", "start": "2013-01-01", "dayCount": 4383}

    def test_manifest_lists_the_files_that_exist(self):
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp)
            for var, month in [("temp", "2015-02"), ("temp", "2015-01"), ("salt", "2024-12")]:
                write_gz(month_path(out, var, month), b"x")
            # an unfinished file is not a month
            (out / "temp" / "2015-03.bin.gz.part").write_bytes(gzip.compress(b"x"))
            m = write_manifest(out, self.surface, (550, 282), (1100, 564))
            self.assertTrue((out / "manifest.json").exists())
        self.assertEqual(m["variables"]["temp"]["months"], ["2015-01", "2015-02"])
        self.assertEqual(m["variables"]["salt"]["months"], ["2024-12"])
        self.assertEqual(m["variables"]["oxygen"]["months"], [])
        self.assertEqual(set(m["variables"]), set(VARIABLES))
        self.assertEqual(m["variables"]["phytoplankton"]["encoding"]["scale"], "log1p")
        self.assertEqual((m["shape"], m["fullShape"], m["factor"]), ([550, 282], [1100, 564], 2))
        self.assertEqual((m["start"], m["dayCount"], len(m["months"])), ("2013-01-01", 4383, 144))
        self.assertTrue(m["delta"])


if __name__ == "__main__":
    unittest.main()
