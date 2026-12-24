import unittest
from unittest.mock import patch

import numpy as np

from oceanpipe import digest
from world.ask import fields, plumes
from world.ask.regions import regions

SIZE = 24
LAT = np.array([47.5 + 0.005 * i for i in range(SIZE)])
LON = np.array([-122.6 + 0.0075 * i for i in range(SIZE)])
ENCODING = {"min": 0, "max": 254, "scale": "linear"}  # a byte is its value


def number(name):
    return next(i for i, r in enumerate(regions(), 1) if r["name"] == name)


class DigestTests(unittest.TestCase):
    """The made-up sea of world/tests/test_ask_fields.py: Elliott Bay in the
    east, Central Puget Sound in the west"""

    def setUp(self):
        water = np.full((SIZE, SIZE), number("Central Puget Sound"))
        water[:, SIZE // 2:] = number("Elliott Bay")
        water[:2] = 0
        self.water = water
        caches = (fields.grid, plumes._neighbours, plumes._nearest_river)
        for started in (
            patch("world.ask.fields.model_cells", lambda: self.water.ravel()),
            patch("world.ask.fields.read_json",
                  lambda path: {"lat": LAT.tolist(), "lon": LON.tolist()}),
            patch("world.ask.plumes.RIVERS", [("Test River", LAT[12], LON[-1])]),
        ):
            started.start()
            self.addCleanup(started.stop)
        for cached in caches:
            cached.cache_clear()
            self.addCleanup(cached.cache_clear)

    def build(self, frames, usual=100, spread=0):
        """`frames`: {(variable, level): a value, or a field, for each day}"""
        series: dict = {}
        for var, level in frames:
            series.setdefault(var, {})[level] = {"hours": [0, 24, 48]}
        manifest = {
            "date": "2026-12-22", "start": "2026-12-22T00:00:00Z",
            "path": "{region}/{var}/{level}/{step}.bin.gz",
            "variables": {var: {"encoding": ENCODING} for var in series},
            "regions": {"full": {"series": series}}}

        def read(path):
            _, var, level, step = path.split("/")
            return np.broadcast_to(
                frames[var, level][int(step[:2])], (SIZE, SIZE)).astype(np.uint8).tobytes()

        days = 365 * 4
        surface = {"start": "2013-01-01", "dayCount": days,
                   "variables": {v: {"encoding": ENCODING} for v in ("temp", "salt")},
                   "series": {"blockSize": 8, "tileSize": 8, "blockRows": 3, "blockCols": 3,
                              "path": "{var}/{ty}-{tx}", "delta": False}}
        record = (usual + spread * np.sin(np.arange(days))).astype(np.uint8)
        with patch.object(digest, "COMPARABLE", {"temp": True}):
            return digest.build(manifest, read, lambda path: np.tile(record, 64).tobytes(),
                                surface, ["Elliott Bay", "Main Basin"])

    def test_means_by_day_and_level(self):
        field = np.full((SIZE, SIZE), 10)
        field[:, SIZE // 2:] = 20
        water = self.build({("temp", "surface"): [field, 30, 40]})["waters"]
        self.assertEqual(water["Elliott Bay"]["days"]["temp"]["surface"], [20, 30, 40])
        # Both are in the Main Basin
        self.assertAlmostEqual(water["Main Basin"]["days"]["temp"]["surface"][0], 15, delta=0.1)
        self.assertEqual(water["Elliott Bay"]["today"]["temp"]["highest"][0], 20)

    def test_unusual_for_the_season_is_notable(self):
        found = self.build({("temp", "surface"): [100, 100, 150]}, spread=10)
        self.assertEqual(found["waters"]["Elliott Bay"]["usual"]["temp"]["percentile"][2], 100)
        self.assertEqual(found["notable"][0]["variable"], "temp")
        self.assertEqual(self.build({("temp", "surface"): [100] * 3}, spread=10)["notable"], [])

    def test_low_oxygen_tide_and_plume(self):
        oxygen = np.full((SIZE, SIZE), 200)
        oxygen[:, SIZE // 2:] = 50
        salt = np.full((SIZE, SIZE), 25)
        salt[9:16, -4:] = 15
        water = self.build({("oxygen", "bottom"): [oxygen] * 3, ("zeta", "surface"): [1, 2, 3],
                            ("salt", "surface"): [salt, 25, 25]})["waters"]["Elliott Bay"]
        self.assertEqual(water["hypoxic_percent"], [100, 100, 100])
        self.assertEqual(water["sea_level_m"], [1, 2, 3])
        self.assertEqual(water["plumes"]["Test River"]["percent"], [11, 0, 0])

    def test_not_compared_where_the_models_disagree(self):
        bay = frozenset([number("Elliott Bay")])
        with patch.object(digest, "COMPARABLE", {"oxygen": {"except": "pugetsound"}}):
            self.assertFalse(digest.is_comparable("oxygen", bay))
            self.assertTrue(digest.is_comparable("oxygen", frozenset([number("Willapa Bay")])))
            self.assertFalse(digest.is_comparable("NO3", bay))

    def test_a_day_without_frames_has_no_mean(self):
        self.assertEqual(len(digest.day_means([0, 4, 24], [np.zeros(3)] * 3)), 2)


if __name__ == "__main__":
    unittest.main()
