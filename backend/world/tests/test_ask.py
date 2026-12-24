import json
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

import responses
from django.test import SimpleTestCase, TestCase, override_settings

from world.archive import archive_forecast
from world.ask import tools
from world.ask.gemini import URL, _plain
from world.ask.ocean import BASE
from world.ask.places import places
from world.ask.regions import water_name

GEMINI = URL.format("test-model")
START = datetime(2026, 12, 21, 16)
LABELS = [(START + timedelta(hours=h)).strftime("%m/%d/%Y - %I%p PST") for h in range(73)]


def drift(lon, lat, east_per_hour):
    return {"x": [str(lon + east_per_hour * h) for h in range(73)], "y": [str(lat)] * 73}


class DrifterToolTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        archive_forecast("PS_tracks.json", [
            drift(-122.50, 47.60, 0),        # stays
            drift(-122.50, 47.60, 0.001),    # 5.4 km east after 72 h
            drift(-122.40, 47.60, -0.001),   # 7.5 km away; arrives from the east
        ], [{"t": LABELS}])

    def test_released_near(self):
        result = tools.run("drifters_released_near",
                           {"lat": 47.6, "lon": -122.5, "radius_km": 3, "area": "puget_sound"})
        [forecast] = result["forecasts"]
        self.assertEqual(forecast["drifters"], 2)
        self.assertAlmostEqual(
            forecast["after_72_hours"]["median_km_from_release"], 2.7, delta=0.1)

    def test_released_near_says_how_far_the_nearest_is(self):
        result = tools.run("drifters_released_near",
                           {"lat": 47.6, "lon": -122.6, "radius_km": 1, "area": "puget_sound"})
        self.assertEqual(result["forecasts"][0]["drifters"], 0)
        self.assertAlmostEqual(result["forecasts"][0]["nearest_release_km"], 7.5, delta=0.1)

    def test_arriving_near(self):
        result = tools.run("drifters_arriving_near",
                           {"lat": 47.6, "lon": -122.5, "radius_km": 3, "area": "puget_sound"})
        [forecast] = result["forecasts"]
        self.assertEqual(
            forecast["drifters_released_elsewhere_that_come_within_radius"], 1)
        # 60 km/degree-ish: within 3 km once 0.04 degrees away, after 60 h
        self.assertAlmostEqual(forecast["hours_until_arrival"]["first"], 60, delta=1)

    def test_released_in_a_named_water(self):
        name = water_name(47.6, -122.5)
        result = tools.run("drifters_released_in", {"water": name.upper(), "area": "puget_sound"})
        self.assertEqual(result["water"], name)
        self.assertGreaterEqual(result["forecasts"][0]["drifters"], 2)

    def test_drift_from_now(self):
        now = (START + timedelta(hours=8 + 24)).replace(tzinfo=UTC)
        with patch("world.ask.tools.timezone.now", return_value=now):
            result = tools.run("drift_from_now", {
                "water": water_name(47.6, -122.5), "hours": 12, "area": "puget_sound"})
        self.assertGreaterEqual(result["drifters"], 2)
        # One of them moves 0.9 km in 12 hours, the other not at all
        self.assertLess(result["median_km_travelled"], 1)
        self.assertEqual(result["percent_still_in_it"], 100)

    def test_arriving_in_a_whole_basin(self):
        result = tools.run("drifters_arriving_in", {"water": "main basin", "area": "puget_sound"})
        self.assertEqual(result["water"], "Main Basin")
        # All three are released in it
        self.assertEqual(result["forecasts"][0]["drifters_released_outside_that_come_in"], 0)

    def test_speed_and_when(self):
        now = START.replace(tzinfo=tools.PACIFIC) + timedelta(hours=10)
        with patch("world.ask.tools.timezone.now", return_value=now):
            result = tools.run("water_speed", {"water": "Puget Sound", "area": "puget_sound"})
        # 0.001 degrees of longitude an hour
        self.assertEqual(result["fastest_of_whole_forecast"]["cm_per_s"], 2)
        self.assertIn("2026-12-2", result["fastest_still_to_come"]["in_the_hour_from"])

    def test_comparison_names_the_longest_track(self):
        result = tools.run("compare_waters", {"by": "track_length", "area": "puget_sound"})
        self.assertAlmostEqual(result["single_longest_track"]["km_travelled"], 5.4, delta=0.1)
        self.assertEqual(result["most"], [])  # fewer than five drifters anywhere

    def test_dates_without_a_forecast(self):
        result = tools.run("drifters_released_near", {
            "lat": 47.6, "lon": -122.5, "area": "puget_sound", "first_date": "2020-01-01"})
        self.assertIn("no archived forecast", result["error"])


class ToolTests(SimpleTestCase):
    def test_bad_arguments_are_explained_not_raised(self):
        for name, arguments in (
            ("nothing", {}),
            ("find_place", {"nome": "x"}),
            ("ocean_history", {"variable": "gold", "water": "all", "group_by": "year"}),
            ("drifters_released_near", {"lat": 1000, "lon": 0, "area": "puget_sound"}),
        ):
            self.assertIn("error", tools.run(name, arguments), name)

    def test_names_waters_as_the_map_does(self):
        # The places of lib/places/__tests__/regions.test.ts
        self.assertEqual(water_name(47.75, -122.85), "Dabob Bay")
        self.assertEqual(water_name(47.62, -121.0), "water without a name")

    def test_answers_lose_their_markdown(self):
        self.assertEqual(_plain("Rivers:\n*   **Skagit**: 3 * 2 km\n- Fraser, -5 °C"),
                         "Rivers:\n• Skagit: 3 * 2 km\n• Fraser, -5 °C")

    def test_suggests_waters_with_a_similar_name(self):
        result = tools.run("drifters_released_in", {"water": "dabob", "area": "puget_sound"})
        self.assertIn("Dabob Bay", result["error"])

    @responses.activate
    def test_tides_turn_where_the_sea_level_does(self):
        responses.get(f"{BASE}/forecast/latest.json", json={"manifest": "d/manifest.json"})
        responses.get(f"{BASE}/forecast/d/manifest.json", json={
            "start": "2026-12-22T00:00:00Z",
            "tides": [{"id": "seattle", "label": "Seattle", "values": [0, 1, 2, 1, -1, 0]}]})
        now = datetime(2026, 12, 22, 3, tzinfo=UTC)
        with patch("world.ask.tools.timezone.now", return_value=now):
            tides = tools.run("tide_forecast", {"station": "seattle"})
        self.assertEqual([(t["tide"], t["at"]) for t in tides["already_passed"]],
                         [("high", "Mon 2026-12-21 18:00 Pacific")])
        self.assertEqual([(t["tide"], t["at"]) for t in tides["coming"]],
                         [("low", "Mon 2026-12-21 20:00 Pacific")])

    def test_finds_places(self):
        names = [p["name"] for p in tools.run("find_place", {"name": "hood canal"})["places"]]
        self.assertIn("Hood Canal", names)
        self.assertGreater(len(places()), 100)


@override_settings(GEMINI_API_KEY="key", GEMINI_MODELS=["test-model"], ASK_DAILY_LIMIT=2)
class AskViewTests(TestCase):
    def ask(self, text="Where is Hood Canal?"):
        return self.client.post("/api/ask", json.dumps(
            {"messages": [{"role": "user", "text": text}]}), content_type="application/json")

    def reply(self, *parts):
        responses.post(GEMINI, json={"candidates": [
            {"content": {"role": "model", "parts": list(parts)}, "finishReason": "STOP"}]})

    @responses.activate
    def test_runs_the_tools_the_model_asks_for(self):
        call = {"functionCall": {"id": "1", "name": "find_place",
                                 "args": {"name": "Hood Canal"}}, "thoughtSignature": "s"}
        self.reply(call)
        self.reply({"text": "West of Seattle."})

        result = self.ask()

        self.assertEqual(result.json(), {
            "answer": "West of Seattle.",
            "tools": [{"name": "find_place", "arguments": {"name": "Hood Canal"}}]})
        sent = json.loads(responses.calls[1].request.body)["contents"]
        self.assertEqual(sent[1]["parts"], [call])
        answered = sent[2]["parts"][0]["functionResponse"]
        self.assertEqual(answered["id"], "1")
        self.assertEqual(answered["response"]["places"][0]["name"], "Hood Canal")

    @responses.activate
    def test_tells_the_model_what_the_page_shows(self):
        self.reply({"text": "Yes."})
        self.client.post("/api/ask", json.dumps({
            "messages": [{"role": "user", "text": "Why?"}], "context": "Hood Canal"}),
            content_type="application/json")
        sent = json.loads(responses.calls[0].request.body)["contents"]
        self.assertEqual([p["text"] for p in sent[-1]["parts"]],
                         ["[The page shows: Hood Canal]", "Why?"])

    @responses.activate
    def test_stops_at_the_daily_limit(self):
        self.reply({"text": "Yes."})
        self.assertEqual([self.ask().status_code for _ in range(3)], [200, 200, 429])
        self.assertEqual(len(responses.calls), 2)

    @responses.activate
    def test_passes_on_that_gemini_is_over_its_limit(self):
        responses.post(GEMINI, status=429)
        self.assertEqual(self.ask().status_code, 429)

    @responses.activate
    @override_settings(GEMINI_MODELS=["busy-model", "test-model"])
    def test_asks_the_next_model_when_one_is_busy(self):
        responses.post(URL.format("busy-model"), status=503)
        self.reply({"text": "Yes."})
        self.assertEqual(self.ask().json()["answer"], "Yes.")

    def test_refuses_what_is_not_a_question(self):
        self.assertEqual(self.ask("x" * 1001).status_code, 400)
        self.assertEqual(self.client.post(
            "/api/ask", "[]", content_type="application/json").status_code, 400)

    @override_settings(GEMINI_API_KEY="")
    def test_is_off_without_a_key(self):
        self.assertEqual(self.client.get("/api/ask").json(), {"enabled": False})
        self.assertEqual(self.ask().status_code, 503)
