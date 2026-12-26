from datetime import date, datetime, timedelta

import responses
from django.test import Client, TestCase

from django.utils import timezone
from unittest import mock


from world.models import LiveOceanDrifterForecast


expected_times_response = [
    {
        "t": [
            "06/22/2026 - 05PM PDT"

        ]
    }
]


expected_tracks_response = [

    {
        "x": [
            "-122.786"

        ],
        "y": [
            "49.000"

        ]
    }
]


def store_forecast():
    """A forecast as an earlier visit left it in the database"""
    return LiveOceanDrifterForecast.objects.create(
        name="PS_tracks.json, PS_times.json for 2026-06-24",
        date_of_query=date(2026, 6, 24),
        tracks_filename="PS_tracks.json",
        # Long enough to be worth compressing
        drifters_forecast=[{"x": ["-122.895"] * 50, "y": ["47.050"] * 50}],
        times=[{"t": ["06/23/2026 - 05PM PDT"]}],
    )


class LiveOceanDrifterForecastViewTests(TestCase):

    times_file = "PS_times.json"
    tracks_file = "PS_tracks.json"

    def setUp(self):

        # Configure test client.
        self.client = Client()

        # Configure mocked responses from upstream endpoint
        upstream_endpoint = "https://s3.kopah.uw.edu/liveocean-web/{}"

        self.times_response = responses.add(
            responses.GET,
            upstream_endpoint.format(self.times_file),
            json=expected_times_response,
            status=200,
            content_type='application/json'
        )

        self.tracks_response = responses.add(
            responses.GET,
            upstream_endpoint.format(self.tracks_file),
            json=expected_tracks_response,
            status=200,
            content_type='application/json'
        )

        responses.add(
            responses.GET,
            '*',
            status=404,
        )

        # Select the forecast from the test
        self.test_forecast = store_forecast()

    @responses.activate
    @mock.patch('world.views.datetime')
    def test_processes_json_into_correct_form(self, mocked_datetime):
        """
        correctly hits cache when a drifter forecast is present in the database
        """

        mocked_datetime.now.return_value = datetime.combine(
            self.test_forecast.date_of_query, datetime.now().time())
        self.assertIsNotNone(self.test_forecast)

        api_endpoint = "/api/forecast/drifters/{}-{}".format(
            self.tracks_file,  self.times_file,)

        result = self.client.get(api_endpoint)

        self.assertIs(self.times_response.call_count, 0,
                      "Upstream times source was called")
        self.assertIs(self.tracks_response.call_count, 0,
                      "Upstream tracks source was called")

        json = result.json()

        self.assertEqual(json["name"], self.test_forecast.name)

        returned_date = datetime.strptime(
            json["date_of_query"], '%Y-%m-%d').date()
        self.assertEqual(returned_date,
                         self.test_forecast.date_of_query)

    @responses.activate
    @mock.patch('world.views.datetime')
    def test_compresses_and_allows_caching(self, mocked_datetime):
        """
        gzips the forecast for clients that accept it, and lets them cache it
        """

        mocked_datetime.now.return_value = datetime.combine(
            self.test_forecast.date_of_query, datetime.now().time())

        api_endpoint = "/api/forecast/drifters/{}-{}".format(
            self.tracks_file,  self.times_file,)

        result = self.client.get(api_endpoint, HTTP_ACCEPT_ENCODING="gzip")

        self.assertEqual(result.status_code, 200)
        self.assertEqual(result["Content-Encoding"], "gzip")
        self.assertIn("public", result["Cache-Control"])
        self.assertIn("max-age=300", result["Cache-Control"])

    @responses.activate
    @mock.patch('world.views.datetime')
    def test_requests_upstream_when_cache_miss(self, mocked_datetime):
        """
        Correctly misses cache when not present in the database. Creates a new forecast.
        """

        # Mock the correct date to not be in the database
        mocked_date = datetime(1993, 1, 1)
        mocked_datetime.now.return_value = mocked_date

        api_endpoint = "/api/forecast/drifters/{}-{}".format(
            self.tracks_file,  self.times_file,)

        result = self.client.get(api_endpoint)

        self.assertIs(self.times_response.call_count, 1,
                      "Upstream times source was not called")
        self.assertIs(self.tracks_response.call_count, 1,
                      "Upstream tracks source was not called")

        json = result.json()

        self.assertNotEqual(json["name"], self.test_forecast.name)

        created_forecast = LiveOceanDrifterForecast.objects.filter(
            date_of_query=mocked_date
        ).first()

        self.assertIsNotNone(
            created_forecast, "Forecast should have been created.")

    @responses.activate
    @mock.patch('world.views.datetime')
    def test_returns_upstream_errors(self, mocked_datetime):
        """
        correctly returns not found error for upstream not found
        """

        # Mock the correct date to not be in the database
        mocked_date = datetime(1993, 1, 1)
        mocked_datetime.now.return_value = mocked_date

        api_endpoint = "/api/forecast/incorrect-endpoint"

        result = self.client.get(api_endpoint)

        self.assertEqual(result.status_code, 404)

        created_forecast = LiveOceanDrifterForecast.objects.filter(
            date_of_query=mocked_date
        ).first()

        self.assertIsNone(created_forecast,
                          "Forecast should not have been created.")


class UpstreamCheckTests(TestCase):
    """
    The stored forecast for today is replaced when upstream uploads a newer
    one, which it does at a time of its own each day.
    """

    times_file = "PS_times.json"
    tracks_file = "PS_tracks.json"
    upstream = "https://s3.kopah.uw.edu/liveocean-web/{}"

    def setUp(self):
        self.client = Client()
        self.forecast = store_forecast()
        self.forecast.upstream_version = '"tracks-1" "times-1"'
        self.forecast.save()
        self.endpoint = "/api/forecast/drifters/{}-{}".format(
            self.tracks_file, self.times_file)

    def mock_upstream(self, tracks_tag, times_tag):
        self.heads = [
            responses.add(responses.HEAD, self.upstream.format(f),
                          headers={"ETag": tag}, status=200)
            for f, tag in ((self.tracks_file, tracks_tag),
                           (self.times_file, times_tag))
        ]
        self.gets = [
            responses.add(responses.GET, self.upstream.format(f),
                          json=body, status=200)
            for f, body in ((self.tracks_file, expected_tracks_response),
                            (self.times_file, expected_times_response))
        ]

    def get_on_forecast_date(self, mocked_datetime):
        mocked_datetime.now.return_value = datetime.combine(
            self.forecast.date_of_query, datetime.now().time())
        return self.client.get(self.endpoint)

    @responses.activate
    @mock.patch('world.views.datetime')
    def test_does_not_ask_upstream_again_soon_after(self, mocked_datetime):
        self.forecast.checked_at = timezone.now() - timedelta(minutes=2)
        self.forecast.save()
        self.mock_upstream('"tracks-2"', '"times-2"')

        self.get_on_forecast_date(mocked_datetime)

        self.assertEqual(
            sum(r.call_count for r in self.heads + self.gets), 0)

    @responses.activate
    @mock.patch('world.views.datetime')
    def test_keeps_the_stored_forecast_when_upstream_is_unchanged(self, mocked_datetime):
        self.mock_upstream('"tracks-1"', '"times-1"')

        result = self.get_on_forecast_date(mocked_datetime)

        self.assertEqual(sum(r.call_count for r in self.heads), 2)
        self.assertEqual(sum(r.call_count for r in self.gets), 0)
        self.assertEqual(result.json()["times"], self.forecast.times)
        self.forecast.refresh_from_db()
        self.assertIsNotNone(self.forecast.checked_at)

    @responses.activate
    @mock.patch('world.views.datetime')
    def test_downloads_a_newer_upload_on_the_same_day(self, mocked_datetime):
        self.mock_upstream('"tracks-2"', '"times-2"')

        result = self.get_on_forecast_date(mocked_datetime)

        self.assertEqual(sum(r.call_count for r in self.gets), 2)
        self.assertEqual(result.json()["times"], expected_times_response)
        self.assertEqual(LiveOceanDrifterForecast.objects.filter(
            date_of_query=self.forecast.date_of_query).count(), 1)
        self.forecast.refresh_from_db()
        self.assertEqual(self.forecast.upstream_version,
                         '"tracks-2" "times-2"')

    @responses.activate
    @mock.patch('world.views.datetime')
    def test_serves_the_stored_forecast_when_upstream_is_down(self, mocked_datetime):
        responses.add(responses.HEAD, self.upstream.format(self.tracks_file),
                      status=503)

        result = self.get_on_forecast_date(mocked_datetime)

        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.json()["times"], self.forecast.times)
