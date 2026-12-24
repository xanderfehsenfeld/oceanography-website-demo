from datetime import datetime, timezone

import responses
from django.core.management import CommandError, call_command
from django.test import SimpleTestCase, TestCase

from world.archive import archive_forecast, parse_time
from world.models import DrifterTrack, DriftForecast, LiveOceanDrifterForecast

UPSTREAM = "https://s3.kopah.uw.edu/liveocean-web/"
TIMES = [{"t": ["06/22/2026 - 05PM PDT", "06/22/2026 - 06PM PDT"]}]
TRACKS = [{"x": ["-122.786", "-122.780"], "y": ["49.000", "49.010"]},
          {"x": ["-122.500", "-122.510"], "y": ["47.600", "47.610"]}]


class ParseTimeTests(SimpleTestCase):
    def test_reads_the_offset_from_the_label(self):
        self.assertEqual(parse_time("06/22/2026 - 05PM PDT"),
                         datetime(2026, 6, 23, 0, tzinfo=timezone.utc))

    def test_tells_apart_the_hour_that_comes_twice(self):
        self.assertEqual(parse_time("11/01/2026 - 01AM PDT").hour, 8)
        self.assertEqual(parse_time("11/01/2026 - 01AM PST").hour, 9)


class ArchiveForecastTests(TestCase):
    def test_keeps_every_track(self):
        forecast = archive_forecast("PS_tracks.json", TRACKS, TIMES)
        self.assertEqual(len(forecast.times), 2)
        track = forecast.tracks.get(drifter_id=1)
        self.assertEqual(track.path.coords, ((-122.5, 47.6), (-122.51, 47.61)))
        self.assertEqual(track.release.coords, (-122.5, 47.6))

    def test_replaces_a_forecast_with_the_same_start(self):
        archive_forecast("PS_tracks.json", TRACKS, TIMES)
        archive_forecast("PS_tracks.json", TRACKS[:1], TIMES)
        self.assertEqual(DriftForecast.objects.count(), 1)
        self.assertEqual(DrifterTrack.objects.count(), 1)

    def test_keeps_nothing_of_files_that_do_not_belong_together(self):
        for tracks in ([{"x": ["-122.7"], "y": ["49.0"]}],
                       [{"x": ["-122.7", "nan"], "y": ["49.0", "49.0"]}]):
            with self.assertRaises(ValueError):
                archive_forecast("PS_tracks.json", tracks, TIMES)
        self.assertEqual(DriftForecast.objects.count(), 0)


class ArchiveCommandTests(TestCase):
    def mock_upstream(self, prefix):
        for kind, body in (("tracks", TRACKS), ("times", TIMES)):
            url = f"{UPSTREAM}{prefix}_{kind}.json"
            responses.head(url, headers={"ETag": f'"{prefix}-{kind}"'})
            responses.get(url, json=body)

    @responses.activate
    def test_does_not_download_the_same_forecast_twice(self):
        self.mock_upstream("PS")
        self.mock_upstream("wgh0")
        call_command("archive_drifters", verbosity=0)
        call_command("archive_drifters", verbosity=0)
        self.assertEqual(DriftForecast.objects.count(), 2)
        gets = [c for c in responses.calls if c.request.method == "GET"]
        self.assertEqual(len(gets), 4)

    @responses.activate
    def test_one_missing_forecast_does_not_cost_the_other(self):
        self.mock_upstream("wgh0")
        with self.assertRaisesMessage(CommandError, "PS_tracks.json"):
            call_command("archive_drifters")
        self.assertEqual(DriftForecast.objects.get().tracks_filename, "wgh0_tracks.json")

    def test_archives_what_the_cache_still_holds(self):
        for name, tracks_filename in (("a", "PS_tracks.json"),
                                      ("b", "willapa25_tracks.json")):
            LiveOceanDrifterForecast.objects.create(
                name=name, date_of_query="2026-06-23", times=TIMES,
                drifters_forecast=TRACKS, tracks_filename=tracks_filename)
        call_command("archive_drifters", "--from-cache")
        self.assertEqual(DriftForecast.objects.get().tracks_filename, "PS_tracks.json")
