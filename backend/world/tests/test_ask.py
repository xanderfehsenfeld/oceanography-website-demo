import json
import time
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

import anthropic
import httpx2
import numpy as np
import requests
import responses
from django.test import SimpleTestCase, TestCase, override_settings
from django.utils import timezone

from world.archive import archive_forecast
from world.ask.wording import in_full, is_whole
from world.ask import buoys, fields, gemini, lines, samples, scenes, tools
from world.ask.cited import Cited
from world.ask.gemini import URL
from world.ask.ocean import BASE
from world.ask.places import places
from world.ask.regions import regions, water_name
from world.ask.unmarked import Unmarked
from world.ask.waters import find_water, lands, lands_in, meant_in, named_in, waters_round, which
from world.ask.when import is_now, time_asked

GEMINI = URL.format("test-model")
START = datetime(2026, 12, 21, 16)
LABELS = [(START + timedelta(hours=h)).strftime("%m/%d/%Y - %I%p PST") for h in range(73)]


def drift(lon, lat, east_per_hour):
    return {"x": [str(lon + east_per_hour * h) for h in range(73)], "y": [str(lat)] * 73}


HERE = {"id": "here", "name": "Here"}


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

    def test_where_none_are_released_those_that_pass_are_told(self):
        with patch("world.ask.tools._water", return_value=("X", lambda region: region is HERE)), \
                patch("world.ask.tools._paths", return_value=[
                    ([(-122.4, 47.6)] * 3, [None, None, HERE]), ([(-122.5, 47.6)] * 3, [None] * 3)]):
            result = tools.run("drifters_released_in", {"water": "X"})
        [forecast] = result["forecasts"]
        self.assertEqual((forecast["drifters"],
                          forecast["drifters_released_outside_that_come_in"]), (0, 1))
        self.assertIn("pass through", result["note"])

    def test_the_place_decides_which_drifters_are_looked_at(self):
        for asked, area in (
            ({"water": "Grays Harbor"}, "willapa_grays_harbor"),
            ({"water": "Elliott Bay"}, "puget_sound"),
            ({"lat": 46.95, "lon": -124.05}, "willapa_grays_harbor"),
            # Both have some there
            ({"water": "Washington shelf"}, None)):
            with self.subTest(asked):
                self.assertEqual(tools._area_of(asked), area)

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
            result = tools.run("water_speed", {"water": "Puget Sound"})
        # 0.001 degrees of longitude an hour
        self.assertEqual(result["fastest_of_whole_forecast"]["cm_per_s"], 2)
        fastest = result["fastest_still_to_come"]
        self.assertIn("2026-12-2", fastest["in_the_hour_from"])
        # A phrase about it shows that very drifter around that hour, by its id
        # or when all of the water's are marked
        cited = Cited()
        row = cited.tag("water_speed", {}, result)["fastest_still_to_come"]
        self.assertNotIn("id", row)
        phrase = f"a drifter reaches {fastest['knots']} knots"
        with patch("world.ask.scenes._tide", return_value={}):
            for mark in (row["show"], "drifters; Everywhere"):
                [scene] = scenes.Marks(cited=cited).feed(f"[{phrase}](show: {mark}).")[1]
                self.assertEqual((scene["layer"], len(scene["paths"])), ("drifter", 1), mark)
                self.assertLess(scene["from"], scene["to"])
                self.assertLessEqual(scene["hours"][-1], 2 * tools.SPEED_HOURS)

    def test_the_fastest_of_all_is_looked_for_everywhere(self):
        archive_forecast("wgh0_tracks.json", [drift(-124.0, 46.6, 0.002)], [{"t": LABELS}])
        of_all = tools.run("water_speed", {})
        in_sound = tools.run("water_speed", {"water": "Puget Sound"})
        self.assertEqual(of_all["water"], "Everywhere")
        self.assertGreater(of_all["fastest_of_whole_forecast"]["cm_per_s"],
                           in_sound["fastest_of_whole_forecast"]["cm_per_s"])

    def test_comparison_leaves_out_waters_with_few_drifters(self):
        result = tools.run("compare_waters", {"by": "track_length", "area": "puget_sound"})
        self.assertEqual(result["most"], [])

    def test_finds_single_drifters_and_shows_them(self):
        archive_forecast("wgh0_tracks.json", [
            drift(-124.0, 46.60, 0),
            # There and back: a long path that ends where it began
            {"x": [-124.0 + 0.01 * (i % 2) for i in range(len(LABELS))],
             "y": [46.60] * len(LABELS)}], [{"t": LABELS}])
        result = tools.run("find_drifters", {})
        self.assertEqual(result["drifters_that_match"], 5)
        path, line = (result[f"longest_{by}"][0]
                      for by in ("along_the_path", "as_the_crow_flies"))
        self.assertGreater(path["km_along_its_path"], 50)
        self.assertLess(path["km_as_the_crow_flies"], 1)
        self.assertAlmostEqual(line["km_as_the_crow_flies"], 5.4, delta=0.1)

        with patch("world.ask.scenes._tide", return_value={}):
            scene = scenes.scene_of(f"drifter; {line['id']}")
        self.assertEqual(len(scene["paths"]), 1)
        self.assertEqual(len(scene["paths"][0]), len(scene["hours"]))
        for wrong in ("drifter; 0-0", "drifter; Elliott Bay", "drifter; " + line["id"] + "999"):
            self.assertIsNone(scenes.scene_of(wrong), wrong)

    def test_finds_drifters_by_where_they_go(self):
        everywhere = tools.run("find_drifters", {"released_in": "Main Basin"})
        self.assertEqual(everywhere["drifters_that_match"], 3)
        self.assertIn("no drifter", tools.run(
            "find_drifters", {"released_in": "Main Basin", "ends_in": "Dabob Bay"})["error"])

    def test_dates_without_a_forecast(self):
        result = tools.run("drifters_released_near", {
            "lat": 47.6, "lon": -122.5, "area": "puget_sound", "first_date": "2020-01-01"})
        self.assertIn("no archived forecast", result["error"])
        # Those of the days to come are in the latest forecast
        for tool in ("drifters_released_near", "find_drifters"):
            result = tools.run(tool, {"first_date": "2026-12-23", **(
                {"lat": 47.6, "lon": -122.5} if "near" in tool else {})})
            self.assertIn("Leave both dates out", result["error"])

    def test_drifters_play_the_hours_of_their_own_forecast(self):
        with patch("world.ask.scenes._tide", return_value={}), \
                patch("world.ask.scenes.fields.cells_in"), \
                patch("world.ask.tools._drifter_area", return_value="puget_sound"):
            for hours, begins, ends in (
                ("", "2026-12-22T00", "2026-12-25T00"),
                ("2026-12-24T14:00 to 2026-12-24T20:00", "2026-12-24T21", "2026-12-25T00")):
                scene = scenes.scene_of(f"drifters; Elliott Bay; {hours}")
                self.assertEqual((scene["from"][:13], scene["to"][:13]), (begins, ends), hours)


    def test_places_where_drifters_end_up_show_those(self):
        """As in issue #252: at each place, by the number there or the time told"""
        cited = Cited()
        begin = datetime(2026, 12, 26, tzinfo=UTC)

        def group(first, last, **ends):
            at = [(begin + timedelta(hours=h)).isoformat() for h in (first, last)]
            return {"water": "Main Basin", "from": at[0], "to": at[1],
                    "ends": {name.replace("_", " "): n for name, n in ends.items()}}

        cited.drifters = [
            group(0, 24, Central_Puget_Sound=98, Admiralty_Inlet=25, Port_Madison=20),
            group(0, 48, Admiralty_Inlet=46, Strait_of_Juan_de_Fuca=11),
            group(0, 72, Admiralty_Inlet=49, Strait_of_Juan_de_Fuca=51),
            group(25, 49, Admiralty_Inlet=44)]

        def scene_of(mark):
            layer, water, when, *_ = [*(part.strip() for part in mark.split(";")), ""]
            first, _, last = when.partition(" to ")
            return {"layer": layer.partition("@")[0], "water": water, "waters": ["m"], "from": first, "to": last}

        def read(text, about="drifters"):
            unmarked = Unmarked([{"id": 1, **scene_of(
                f"{about}; Main Basin; {cited.drifters[0]['from']} to {cited.drifters[0]['to']}")}],
                {}, ["Main Basin"], when=None, cited=cited)
            events = [*unmarked.feed(text), *unmarked.finish()]
            return ("".join(e.get("text", "") for e in events),
                    [(e["scene"]["into"]["water"], e["scene"]["to"][:13])
                     for e in events if "scene" in e])

        with patch("world.ask.unmarked.scene_of", side_effect=scene_of), \
                patch("world.ask.unmarked.timezone.now", return_value=begin + timedelta(hours=25)):
            text, found = read(
                "[Most of the drifters](#1) are still here. Others had reached Admiralty Inlet (25) "
                "and **Port Madison**: 20. Over the next 24 hours more gather in Admiralty Inlet. "
                "By Monday afternoon a quarter are in the Strait of Juan de Fuca.\n\n"
                "The drifters' middle is north of Port Madison.\n"
                "Admiralty Inlet is deep. Elliott Bay has 25.")
            self.assertEqual(text, (
                "[Most of the drifters](#1) are still here. Others had reached "
                "[Admiralty Inlet (25)](#2) and [**Port Madison**](#3): 20. Over the next 24 hours "
                "more gather in [Admiralty Inlet](#4). "
                "By Monday afternoon a quarter are in the [Strait of Juan de Fuca](#5).\n\n"
                "The drifters' middle is north of Port Madison.\n"
                "Admiralty Inlet is deep. Elliott Bay has 25."))
            self.assertEqual(found, [
                ("Admiralty Inlet", "2026-12-27T00"), ("Port Madison", "2026-12-27T00"),
                ("Admiralty Inlet", "2026-12-28T01"), ("Strait of Juan de Fuca", "2026-12-29T00")])
            # Not all of the basin that is called the same
            [scene] = [e["scene"] for e in Unmarked([], {}, [], when=None, cited=cited).feed(
                "Admiralty Inlet (25).\n") if "scene" in e]
            self.assertEqual(scene["into"]["waters"], [
                region["id"] for region in regions() if region["name"] == "Admiralty Inlet"])
            # The same again is the same scene, and one of another subject is none
            self.assertEqual(read("Admiralty Inlet (25), so Admiralty Inlet (25).")[1],
                             [("Admiralty Inlet", "2026-12-27T00")])
            for other in ("Admiralty Inlet (25%) is wide.",
                          "[Many drifters reach Admiralty Inlet](#1)."):
                self.assertEqual(read(other, "salt"), (other, []))
            # There it shows what the sentence is about, not drifters
            self.assertEqual(read("[It is salty](#1) in Admiralty Inlet.", "salt"),
                             ("[It is salty](#1) in [Admiralty Inlet](#1).", []))

    def test_what_drifters_do_is_kept_for_the_links(self):
        name = water_name(47.6, -122.5)
        cited = Cited()
        result = tools.run("drifters_released_in", {"water": name})
        self.assertNotIn(tools.DRIFTER_GROUPS, cited.tag("drifters_released_in", {}, result))
        self.assertEqual([group["to"][:13] for group in cited.drifters],
                         ["2026-12-23T00", "2026-12-24T00", "2026-12-25T00"])
        [forecast] = result["forecasts"]
        self.assertEqual(cited.drifters[0]["ends"], forecast["after_24_hours"]["waters"])


class ToolTests(SimpleTestCase):
    def test_bad_arguments_are_explained_not_raised(self):
        for name, arguments in (
            ("nothing", {}),
            ("find_place", {"nome": "x"}),
            ("ocean_history", {"variable": "gold", "water": "all", "group_by": "year"}),
            ("drifters_released_near", {"lat": 1000, "lon": 0, "area": "puget_sound"}),
        ):
            self.assertIn("error", tools.run(name, arguments), name)

    def test_gemini_would_accept_the_declarations(self):
        """It refuses every question if one of them is wrong"""
        for tool in tools.DECLARATIONS:
            for name, value in tool.get("parameters", {}).get("properties", {}).items():
                with self.subTest(tool=tool["name"], argument=name):
                    self.assertIsInstance(value.get("type"), str)
                    self.assertLessEqual(set(value), {"type", "description", "enum", "items"})

    def test_names_waters_as_the_map_does(self):
        # The places of lib/places/__tests__/regions.test.ts
        self.assertEqual(water_name(47.75, -122.85), "Dabob Bay")
        self.assertEqual(water_name(47.62, -121.0), "water without a name")

    def test_finds_the_waters_in_a_question(self):
        self.assertEqual(named_in("Is hood canal like Elliott Bay?"), ["Hood Canal", "Elliott Bay"])
        self.assertEqual(named_in("How deep is the sea?"), [])

    def test_a_name_that_waters_share_is_no_water(self):
        one, other = "Hale Passage near Carr Inlet", "Hale Passage near Rosario Strait"
        result = tools.run("drifters_released_in", {"water": "Hale Passage", "area": "puget_sound"})
        self.assertIn(one, result["error"])
        self.assertIn(other, result["error"])
        self.assertEqual(named_in("Drifters in hale passage"), ["hale passage"])
        # The one named last is meant. Not after both, as when asked which
        meant = meant_in(["Hale Passage?", f"The reader picked {one}."])
        self.assertEqual(which("Hale Passage + Elliott Bay", meant), f"{one}+ Elliott Bay")
        self.assertEqual(which(["hale passage", 3], meant), [one, 3])
        self.assertEqual(named_in("Drifters in hale passage", meant), [one])
        self.assertEqual(meant_in([one, f"{one} or {other}?"]), {})

    def test_a_place_on_land_stands_for_the_waters_round_it(self):
        orcas = waters_round(lands()["orcas island"])
        self.assertIn("East Sound", orcas)
        for asked in ("Orcas Island", "orcas", "the waters around Orcas Island"):
            name, is_in = find_water(asked)
            self.assertEqual(name, "Orcas Island")
            self.assertTrue(is_in({"id": lands()["orcas island"]["waters"][0]}))
        self.assertEqual(find_water("the San Juans")[0], "San Juan Islands")
        # Every one of them is somewhere, and has a name of its own
        for land in lands().values():
            self.assertTrue(waters_round(land), land["name"])
            self.assertEqual(find_water(land["name"])[0], land["name"])

    def test_finds_the_places_on_land_in_a_question(self):
        self.assertEqual(lands_in("Is it warm near seattle or Orcas Island?"),
                         ["Seattle", "Orcas Island"])
        # Waters' own names, and ordinary words
        for text in ("The Vancouver Island shelf", "How is Port Townsend?", "Along the shoreline"):
            self.assertEqual(lands_in(text), [], text)

    def test_suggests_waters_with_a_similar_name(self):
        result = tools.run("drifters_released_in", {"water": "dabob", "area": "puget_sound"})
        self.assertIn("Dabob Bay", result["error"])

    @responses.activate
    def test_tides_turn_where_the_sea_level_does(self):
        fields._newest.clear()
        self.addCleanup(fields._newest.clear)
        responses.get(f"{BASE}/forecast/latest.json", json={"manifest": "d/manifest.json"})
        responses.get(f"{BASE}/forecast/d/manifest.json", json={
            "start": "2026-12-22T00:00:00Z",
            "tides": [{"id": "seattle", "label": "Seattle", "values": [0, 1, 2, 1, -1, 0]}]})
        now = datetime(2026, 12, 22, 3, tzinfo=UTC)
        with patch("world.ask.tools.timezone.now", return_value=now):
            tides = tools.run("tide_forecast", {"water": "seattle"})
        self.assertEqual([(t["tide"], t["at"]) for t in tides["already_passed"]],
                         [("high", "Mon 2026-12-21 18:00 Pacific")])
        self.assertEqual([(t["tide"], t["at"]) for t in tides["coming"]],
                         [("low", "Mon 2026-12-21 20:00 Pacific")])

    def test_the_largest_tide_of_all_is_no_average(self):
        names = [region["name"] for region in regions()[:2]]
        waters = {names[0]: {"sea_level_m": [0, 1, 0, 1, 0]},
                  names[1]: {"sea_level_m": [0, 2, 0, 2, 0]}}
        with patch("world.ask.tools._large", return_value=[1, 2]), \
                patch("world.ask.tools.digest.read", return_value={"waters": waters}), \
                patch("world.ask.tools.fields.latest", return_value={"start": "2026-12-22T00:00:00Z"}):
            tides = tools.run("tide_forecast", {})
        self.assertEqual(tides["largest_swing_between_two_turns"],
                         [f"{names[1]}: 6.6", f"{names[0]}: 3.3"])

    @responses.activate
    def test_does_not_go_back_to_an_older_forecast(self):
        fields._newest.clear()
        self.addCleanup(fields._newest.clear)
        for day in ("2026-12-24", "2026-12-23"):
            responses.get(f"{BASE}/forecast/latest.json", json={"manifest": f"{day}/manifest.json"})
        with patch("world.ask.fields.read_json", side_effect=lambda path: path), \
                patch("world.ask.fields.LATEST_SECONDS", -1):
            self.assertEqual({fields.latest(), fields.latest()},
                             {"forecast/2026-12-24/manifest.json"})

    def test_finds_places(self):
        names = [p["name"] for p in tools.run("find_place", {"name": "hood canal"})["places"]]
        self.assertIn("Hood Canal", names)
        self.assertGreater(len(places()), 100)
        [island] = tools.run("find_place", {"name": "Orcas"})["on_land"]
        self.assertIn("East Sound", island["waters_around_it"])
        self.assertIn("error", tools.run("find_place", {"name": "Atlantis"}))


@override_settings(GEMINI_API_KEY="key", GEMINI_MODELS=["test-model"], CLAUDE_API_KEY="",
                   CLAUDE_MODEL="claude-opus-5-6", ASK_DAILY_LIMIT=2)
class AskViewTests(TestCase):
    def ask(self, text="Where is Hood Canal?"):
        return self.client.post("/api/ask", json.dumps(
            {"messages": [{"role": "user", "text": text}]}), content_type="application/json")

    def reply(self, *parts):
        """Gemini's answer, each part in a piece of its own"""
        responses.post(GEMINI, body="".join(
            "data: " + json.dumps({"candidates": [
                {"content": {"role": "model", "parts": [part]}}]}) + "\r\n\r\n"
            for part in parts))

    def stream(self, text="Where is Hood Canal?"):
        response = self.client.post("/api/ask", json.dumps(
            {"messages": [{"role": "user", "text": text}]}), content_type="application/json",
            headers={"Accept": "application/x-ndjson"})
        events = [json.loads(line) for line in b"".join(response.streaming_content).splitlines()]
        # Which model writes is told for the feedback on an answer
        self.assertTrue(any("model" in event for event in events))
        return [event for event in events if "model" not in event]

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
    @patch("world.ask.scenes._rivers", return_value={})
    def test_streams_what_it_does_and_writes(self, _):
        self.reply({"text": "Let me look."},
                   {"functionCall": {"name": "find_place", "args": {"name": "Hood Canal"}}})
        self.reply({"text": "It is [in the we"}, {"text": "st](show: place; Hood Canal)"},
                   {"text": " of [Seattle](show: gold; Hood Canal)."})
        events = self.stream()
        self.assertEqual(events[:2], [
            {"reset": True},
            {"tool": {"name": "find_place", "arguments": {"name": "Hood Canal"}}}])
        [scene] = [event["scene"] for event in events if "scene" in event]
        self.assertEqual((scene["id"], scene["layer"], scene["water"]),
                         (1, "place", "Hood Canal"))
        self.assertEqual("".join(event.get("text", "") for event in events[2:]),
                         "It is [in the west](#1) of Seattle.")
        self.assertEqual(events[-1], {"done": True})

    @responses.activate
    def test_where_it_is_in_the_code_is_for_the_reader_only(self):
        self.reply({"functionCall": {"name": "how_it_is_worked_out", "args": {"about": "salinity"}}})
        self.reply({"text": "Rivers freshen it."})
        source = {"title": "Rivers", "url": "https://github.com/x"}
        with patch("world.ask.tools.run", return_value={"in_short": "So.", "sources": [source]}):
            events = self.stream("How is salinity calculated?")
        self.assertIn({"sources": [source]}, events)
        self.assertNotIn("github.com", responses.calls[-1].request.body.decode())

    @responses.activate
    def test_says_in_the_stream_what_goes_wrong_later(self):
        self.reply({"functionCall": {"name": "find_place", "args": {"name": "Hood Canal"}}})
        responses.post(GEMINI, status=500)
        self.assertEqual(self.stream()[-1], {"error": "The assistant is not working right now."})

    @responses.activate
    def test_a_speed_is_shown_by_drifters_whatever_is_marked(self):
        self.reply({"functionCall": {"name": "water_speed", "args": {}}})
        self.reply({"text": "Up to 3 knots."})
        with patch("world.ask.gemini.tools.run", return_value={tools.MARK: "drifters; x"}), \
                patch("world.ask.gemini.scene_of", return_value={"layer": "drifters"}):
            events = self.stream()
        # And it had to look something up first
        self.assertEqual(
            [json.loads(call.request.body)["toolConfig"]["functionCallingConfig"]["mode"]
             for call in responses.calls], ["ANY", "AUTO"])
        self.assertEqual(events[1:3], [
            {"scene": {"id": 0, "layer": "drifters"}}, {"text": "Up to 3 knots."}])
        # All of them would hide the one that is asked about
        self.reply({"functionCall": {"name": "water_speed", "args": {}}})
        self.reply({"text": "Up to 3 knots."})
        with patch("world.ask.gemini.tools.run", return_value={tools.MARK: "drifters; x"}), \
                patch("world.ask.gemini.scene_of", return_value={"layer": "drifters"}):
            self.assertEqual(self.stream("Which drifter is fastest?")[1],
                             {"text": "Up to 3 knots."})

    @responses.activate
    def test_an_answer_about_drifters_shows_some(self):
        for name, result, mark in (
            ("drifters_arriving_in", {"water": "Grays Harbor"}, "arriving; Grays Harbor;"),
            ("find_drifters", {"longest_along_the_path": [{"id": "1-2"}]}, "drifter; 1-2;")):
            self.reply({"functionCall": {"name": name, "args": {}}})
            self.reply({"text": "There are many."})
            with patch("world.ask.gemini.tools.run", return_value=result), \
                    patch("world.ask.gemini.scene_of", return_value={"layer": "drifters"}) as shown:
                events = self.stream("Which drifters pass?")
            shown.assert_called_once_with(mark)
            self.assertEqual(events[-2:], [{"scene": {"id": 0, "layer": "drifters"}}, {"done": True}])

    @responses.activate
    def test_tells_the_model_what_the_page_shows(self):
        self.reply({"text": "Yes."})
        self.client.post("/api/ask", json.dumps({
            "messages": [{"role": "user", "text": "Why is it green?"}], "context": "Hood Canal"}),
            content_type="application/json")
        sent = json.loads(responses.calls[0].request.body)["contents"]
        self.assertEqual([p["text"] for p in sent[-1]["parts"]][:2],
                         ["[The page shows: Hood Canal]", "Why is it green?"])

    @responses.activate
    def test_a_named_water_is_looked_up_before_the_model_is_asked(self):
        self.reply({"text": "Fresh."})
        with patch("world.ask.tools.has_buoys", return_value=False), \
                patch("world.ask.tools.run", return_value={
                "water": "Dabob Bay", "forecast": {
                    "daily_means_by_level": {},
                    "first_day_surface_extremes_as_value_lat_lon": {}}, "tide": {}, "depth": {},
                "drifters_next_24_hours": {}}):
            events = self.stream("How is dabob bay?")
        self.assertEqual(events[0], {
            "tool": {"name": "water_report", "arguments": {"water": "Dabob Bay"}}})
        sent = json.loads(responses.calls[0].request.body)
        self.assertIn("Already looked up", sent["contents"][-1]["parts"][1]["text"])
        self.assertEqual(sent["toolConfig"]["functionCallingConfig"]["mode"], "AUTO")

    @responses.activate
    def test_the_model_is_told_which_waters_are_round_a_place_on_land(self):
        self.reply({"text": "Fast."})
        self.stream("What are the currents around Orcas Island?")
        sent = json.loads(responses.calls[0].request.body)["contents"]
        self.assertIn("East Sound", sent[-1]["parts"][1]["text"])

    @responses.activate
    @patch("world.ask.scenes._rivers", return_value={})
    def test_the_water_picked_is_the_one_meant(self, _):
        self.reply({"functionCall": {"name": "tide_forecast", "args": {"water": "Hale Passage"}}})
        self.reply({"text": "It is [here](show: place; Hale Passage)."})
        with patch("world.ask.tools.run", return_value={"tide": "high"}):
            response = self.client.post("/api/ask", json.dumps({
                "messages": [{"role": "user", "text": "Where is Hale Passage?"}],
                "context": "The reader picked Hale Passage near Carr Inlet on the map."}),
                content_type="application/json", headers={"Accept": "application/x-ndjson"})
            events = [json.loads(line) for line in response.streaming_content][1:]
        picked = "Hale Passage near Carr Inlet"
        self.assertEqual(events[0]["tool"]["arguments"], {"water": picked})
        [scene] = [event["scene"] for event in events if "scene" in event]
        self.assertEqual((scene["water"], len(scene["waters"])), (picked, 1))

    def ask_in_full(self, typed, full, context="The reader picked Hood Canal on the map."):
        responses.post(GEMINI.replace("streamGenerateContent", "generateContent").split("?")[0], json={
            "candidates": [{"content": {"parts": [{"text": full}]}}]})
        return in_full([{"role": "user", "text": typed}], context)

    @responses.activate
    def test_a_few_words_become_a_whole_question(self):
        full = "What are the tides doing in Hood Canal?"
        self.assertEqual(self.ask_in_full("tides", full + "\n"), full)
        self.reply({"text": "They rise."})
        events = self.stream("tides hood canal")
        self.assertEqual(events[0], {"question": full})
        self.assertIn(full, responses.calls[-1].request.body.decode())
        # Not about a water that nobody named, and nothing but a question
        for other in ("What are the tides doing in Dabob Bay?", "tides", "I cannot help."):
            responses.reset()
            self.assertIsNone(self.ask_in_full("tides", other))

    @responses.activate
    def test_a_whole_question_stays_as_it_is(self):
        for typed in ("How salty is Elliott Bay tomorrow morning", "Show me the tides there"):
            self.assertIsNone(in_full([{"role": "user", "text": typed}], ""))
        self.assertEqual(len(responses.calls), 0)
        for typed in ("tides", "And tomorrow?", "what about the bottom?", "Why?"):
            self.assertFalse(is_whole(typed), typed)

    @responses.activate
    def test_asks_the_reader_and_takes_the_choice(self):
        choices = ["Hale Passage near Carr Inlet", "Hale Passage near Rosario Strait"]
        self.reply({"functionCall": {"name": "ask_reader", "args": {
            "question": "Which one?", "choices": choices}}})
        self.assertEqual(self.stream("Drifters in Hale Passage"), [
            {"text": "Which one?"}, {"choices": choices}, {"done": True}])
        sent = json.loads(responses.calls[-1].request.body)["contents"]
        self.assertIn(choices[1], sent[0]["parts"][1]["text"])

        self.reply({"text": "They go north."})
        self.client.post("/api/ask", json.dumps({"messages": [
            {"role": "user", "text": "Drifters in Hale Passage"},
            {"role": "assistant", "text": "Which one?"},
            {"role": "user", "text": choices[0]}]}), content_type="application/json")
        sent = json.loads(responses.calls[-1].request.body)["contents"]
        self.assertIn("the reader's choice", sent[-1]["parts"][1]["text"])
        self.assertNotIn("Several waters", json.dumps(sent))

    @responses.activate
    def test_thinking_aloud_is_no_answer(self):
        self.reply({"text": "It goes north. "}, {"text": "*Wait:* the tool returned another."})
        self.reply({"text": "It goes south."})
        events = self.stream()
        self.assertEqual(events, [
            {"text": "It goes north."}, {"reset": True}, {"text": "It goes south."},
            {"done": True}])

    @responses.activate
    def test_is_asked_again_when_it_writes_nothing(self):
        self.reply({"text": ""})
        self.reply({"text": "Yes."})
        self.assertEqual(self.ask().json()["answer"], "Yes.")

    @responses.activate
    @override_settings(GEMINI_MODELS=["mute-model", "test-model"])
    def test_asks_the_next_model_when_one_writes_nothing(self):
        responses.post(URL.format("mute-model"), body="")
        self.reply({"text": "Yes."})
        self.assertEqual(self.ask().json()["answer"], "Yes.")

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

    @responses.activate
    @override_settings(GEMINI_MODELS=["silent-model", "test-model"])
    def test_asks_the_next_model_when_one_falls_silent(self):
        # How requests reports a read timeout in a streamed body
        responses.post(URL.format("silent-model"), body=requests.ConnectionError("timed out"))
        self.reply({"text": "Yes."})
        self.assertEqual(self.ask().json()["answer"], "Yes.")

    @responses.activate
    def test_a_long_look_has_signs_of_life(self):
        self.reply({"functionCall": {"name": "find_drifters", "args": {}}})
        self.reply({"text": "85 km."})

        def slowly(*_):
            time.sleep(0.2)
            return {"km": 85}

        with patch.object(gemini, "STILL_HERE_SECONDS", 0.05), \
                patch("world.ask.tools.run", slowly):
            events = self.stream()
        self.assertEqual(events[0]["tool"]["name"], "find_drifters")
        self.assertIn({"waiting": True}, events[1:-2])
        self.assertEqual(events[-2:], [{"text": "85 km."}, {"done": True}])

    def claude(self, *replies):
        """Claude's replies, each the blocks of one or a status that is no
        success. What it is sent is in the list returned"""
        sent = []

        def answer(request):
            sent.append(json.loads(request.content))
            reply = replies[len(sent) - 1]
            if isinstance(reply, int):
                return httpx2.Response(reply, json={"type": "error", "error": {
                    "type": "invalid_request_error", "message": "Your credit balance is too low"}})
            events = [{"type": "message_start", "message": {
                "id": "m", "type": "message", "role": "assistant", "model": "claude-opus-5-6",
                "content": [], "stop_reason": None, "stop_sequence": None,
                "usage": {"input_tokens": 100_000, "output_tokens": 1}}}]
            for i, block in enumerate(reply):
                empty, delta = {
                    "text": ({"text": ""}, {"type": "text_delta", "text": block.get("text")}),
                    "thinking": ({"thinking": "", "signature": ""},
                                 {"type": "signature_delta", "signature": block.get("signature")}),
                    "tool_use": ({"input": {}}, {"type": "input_json_delta",
                                                 "partial_json": json.dumps(block.get("input"))}),
                }[block["type"]]
                events += [
                    {"type": "content_block_start", "index": i, "content_block": block | empty},
                    {"type": "content_block_delta", "index": i, "delta": delta},
                    {"type": "content_block_stop", "index": i}]
            uses = reply[-1]["type"] == "tool_use"
            events += [
                {"type": "message_delta", "usage": {"output_tokens": 5000}, "delta": {
                    "stop_reason": "tool_use" if uses else "end_turn", "stop_sequence": None}},
                {"type": "message_stop"}]
            return httpx2.Response(200, headers={"content-type": "text/event-stream"}, text="".join(
                f"event: {event['type']}\ndata: {json.dumps(event)}\n\n" for event in events))

        client = anthropic.Anthropic(api_key="key", max_retries=0, http_client=httpx2.Client(
            transport=httpx2.MockTransport(answer)))
        patched = patch("world.ask.claude._client", return_value=client)
        patched.start()
        self.addCleanup(patched.stop)
        return sent

    @override_settings(CLAUDE_API_KEY="key")
    def test_claude_is_asked_first(self):
        thought = {"type": "thinking", "thinking": "", "signature": "s"}
        use = {"type": "tool_use", "id": "1", "name": "find_place", "input": {"name": "Hood Canal"}}
        sent = self.claude([thought, use], [{"type": "text", "text": "West of Seattle."}])
        self.assertEqual(self.ask().json(), {
            "answer": "West of Seattle.",
            "tools": [{"name": "find_place", "arguments": {"name": "Hood Canal"}}]})
        first, second = sent
        # Anything that it was sent before and that is not the same is an error
        self.assertEqual(second["messages"][:1], first["messages"])
        self.assertEqual((second["system"], second["tools"]), (first["system"], first["tools"]))
        self.assertEqual([block["type"] for block in second["messages"][1]["content"]],
                         ["thinking", "tool_use"])
        [result] = second["messages"][2]["content"]
        self.assertEqual((result["type"], result["tool_use_id"]), ("tool_result", "1"))

    @responses.activate
    @override_settings(CLAUDE_API_KEY="key")
    def test_gemini_is_asked_when_the_credits_are_used_up(self):
        sent = self.claude(400, 429)
        self.reply({"text": "Yes."})
        for _ in range(2):
            self.assertEqual(self.ask().json()["answer"], "Yes.")
        self.assertEqual(len(sent), 2)

    def test_refuses_what_is_not_a_question(self):
        self.assertEqual(self.ask("x" * 1001).status_code, 400)
        self.assertEqual(self.client.post(
            "/api/ask", "[]", content_type="application/json").status_code, 400)

    @override_settings(CLAUDE_API_KEY="key", GEMINI_MODELS=["one", "two"])
    def test_simple_questions_are_for_gemini(self):
        claude = "claude-opus-5-6"
        for question in ("When is the next high tide in Seattle?", "How deep is Hood Canal?",
                         "Which rivers feed Budd Inlet?"):
            self.assertEqual(gemini.models(question), ["one", claude, "two"], question)
        for question in ("Why is Hood Canal low in oxygen?", "Where is the Fraser River plume?",
                         "How warm is Hood Canal compared to Dabob Bay?",
                         "Tell me everything", "What is Hood Canal like right now?"):
            self.assertEqual(gemini.models(question), [claude, "one", "two"], question)

    def test_only_the_website_may_ask_from_a_browser(self):
        site = "dreamy-dragon-8b4e86.netlify.app"
        for origin, may in {f"https://{site}": True, f"https://deploy-preview-1--{site}": True,
                            f"https://{site}.example.com": False}.items():
            for response in (self.client.options("/api/ask", headers={"origin": origin}),
                             self.client.get("/api/ask", headers={"origin": origin})):
                self.assertEqual(
                    response.get("Access-Control-Allow-Origin"), origin if may else None)

    @override_settings(GEMINI_API_KEY="")
    def test_is_off_without_a_key(self):
        self.assertEqual(self.client.get("/api/ask").json(), {"enabled": False})
        self.assertEqual(self.ask().status_code, 503)


@patch("world.ask.scenes.tools.drifter_hours", return_value=(
    datetime(2026, 12, 22, tzinfo=UTC), datetime(2026, 12, 25, tzinfo=UTC)))
@patch("world.ask.scenes.fields.cells_in")
@patch("world.ask.scenes._rivers", return_value={"rivers": [["Test River", 47, -122]]})
@patch("world.ask.scenes._tide", return_value={"tide": "of Hood Canal"})
@patch("world.ask.scenes.fields.latest", return_value={"start": "2026-12-22T00:00:00Z"})
class SceneTests(SimpleTestCase):
    def test_a_window_is_in_pacific_time(self, *_):
        scene = scenes.scene_of("drifters; Elliott Bay; 2026-12-23T12:00 to 2026-12-23T18:00")
        self.assertEqual(scene["from"], "2026-12-23T20:00:00+00:00")
        self.assertEqual(scene["to"], "2026-12-24T02:00:00+00:00")

    def test_without_a_window_in_the_forecast_it_is_all_of_it(self, *_):
        for when in ("2019-01-01T00:00 to 2019-01-02T00:00", "this afternoon", ""):
            scene = scenes.scene_of(f"temp; Elliott Bay; {when}")
            self.assertEqual(scene["from"], "2026-12-22T00:00:00+00:00", when)
            self.assertEqual(scene["to"], "2026-12-25T00:00:00+00:00", when)

    def test_the_time_a_question_asks_about(self, *_):
        now = datetime(2026, 12, 24, 22, tzinfo=UTC)  # Thursday 2 PM
        for question, hours in (
            ("How is it tomorrow morning?", "2026-12-25T06:00 to 2026-12-25T12:00"),
            ("Drifters tonight?", "2026-12-24T18:00 to 2026-12-25T06:00"),
            ("How salty is it on Saturday?", "2026-12-26T00:00 to 2026-12-27T00:00"),
            ("Tide at 6 pm", "2026-12-24T16:00 to 2026-12-24T20:00"),
            ("over the next 12 hours", "2026-12-24T14:00 to 2026-12-25T02:00"),
            ("on 2026-12-25", ""), ("How is it now?", None), ("How may the plume move?", None),
            ("What is it like in Elliott Bay?", None)):
            self.assertEqual(time_asked(question, now), hours, question)

    def test_a_mark_is_about_the_time_asked_about(self, *_):
        given, asked = "2026-12-23T12:00 to 2026-12-23T18:00", "2026-12-24T06:00 to 2026-12-24T12:00"
        for mark, when, begins in (
            (f"; {given}", asked, "2026-12-23T20"), ("", asked, "2026-12-24T14"),
            (f"; {given}", "", "2026-12-23T20"), (f"; {given}", None, "2026-12-22T00")):
            _, [scene] = scenes.Marks(when=when).feed(f"[x](show: temp; Elliott Bay{mark})")
            self.assertEqual(scene["from"][:13], begins)
        # What the phrase itself tells of goes first
        now = datetime(2026, 12, 22, 22, tzinfo=UTC)
        with patch("django.utils.timezone.now", return_value=now):
            for text, when, begins, ends in (
                # Without hours in the mark, and none in the question
                ("[stays over the next 24 hours](show: drifters; Elliott Bay)", None,
                 "2026-12-22T22", "2026-12-23T22"),
                ("[falls tonight](show: tide; Elliott Bay)", asked, "2026-12-23T02", "2026-12-23T14"),
                # The day of a clock time is the mark's, or the question's
                (f"[falls until 6 PM](show: tide; Elliott Bay; {given})", None,
                 "2026-12-23T20", "2026-12-24T02"),
                ("[falls until 6 AM](show: tide; Elliott Bay)", asked, "2026-12-24T14", "2026-12-24T20"),
                # Named before the phrase
                (f"Until 6 PM [it falls](show: tide; Elliott Bay; {given})", None,
                 "2026-12-23T20", "2026-12-24T02")):
                _, [scene] = scenes.Marks(when=when).feed(text)
                self.assertEqual((scene["from"][:13], scene["to"][:13]), (begins, ends), text)
            unmarked = Unmarked([], {}, ["Elliott Bay"], when=None)
            found = [part["scene"]["from"][:13] for sentence in (
                "The tide is at 1.2 m. ", "Tonight the tide falls to 0.3 m. ", "The tide is at 1 m.")
                for part in unmarked.feed(sentence) if "scene" in part]
            self.assertEqual(found, ["2026-12-22T00", "2026-12-23T02"])
        unmarked = Unmarked([], {}, ["Elliott Bay"], when=asked)
        [scene, _] = [*unmarked.feed("It is 9 °C warm."), *unmarked.finish()]
        self.assertEqual(scene["scene"]["from"][:13], "2026-12-24T14")

    def test_layers_levels_and_waters(self, *_):
        scene = scenes.scene_of("oxygen@bottom; hood canal + Elliott Bay")
        self.assertEqual((scene["layer"], scene["level"], scene["water"]),
                         ("oxygen", "bottom", "Hood Canal and Elliott Bay"))
        self.assertGreater(len(scene["waters"]), 10)
        self.assertEqual(scenes.scene_of("temp@30 m; Elliott Bay")["level"], "30")
        self.assertEqual(scenes.scene_of("temp; everywhere")["waters"], [])
        for wrong in ("gold; Elliott Bay", "temp; Atlantis", "temp@7; Elliott Bay", "temp"):
            self.assertIsNone(scenes.scene_of(wrong), wrong)

    def test_rivers_are_named_only_where_fresh_water_is_the_subject(self, *_):
        self.assertIn("rivers", scenes.scene_of("salt; Elliott Bay"))
        self.assertIn("rivers", scenes.scene_of("place; Elliott Bay"))
        for quiet in ("temp; Elliott Bay", "drifters; Elliott Bay", "salt; everywhere"):
            self.assertNotIn("rivers", scenes.scene_of(quiet), quiet)
        self.assertIn("tide", scenes.scene_of("temp; Elliott Bay"))
        for name in ("zeta", "Water height", "sea level@surface"):
            self.assertEqual(scenes.scene_of(f"{name}; Elliott Bay")["layer"], "tide")
        self.assertNotIn("tide", scenes.scene_of("place; Elliott Bay"))

    def marked(self, text, waters=("Elliott Bay",), level="surface"):
        unmarked = Unmarked([], {}, list(waters), level)
        events = [e for letter in text for e in unmarked.feed(letter)] + list(unmarked.finish())
        return ("".join(e.get("text", "") for e in events),
                [(e["scene"]["layer"], e["scene"].get("level"), e["scene"]["water"])
                 for e in events if "scene" in e])

    def test_a_forecast_value_is_marked_if_the_model_forgot(self, *_):
        text, found = self.marked(
            "The model shows surface phytoplankton concentrations in the Central Puget Sound are "
            "currently low, between 0.1 and 0.15 mmol N/m³. Phytoplankton stays at 0.1.",
            ["Central Puget Sound"])
        self.assertIn("[phytoplankton concentrations in the Central Puget Sound](#1)", text)
        self.assertIn("[Phytoplankton stays at 0.1](#1)", text)
        self.assertEqual(found, [("phytoplankton", "surface", "Central Puget Sound")])
        # In a list, under a bold name; and what is not named is where it was asked about
        text, found = self.marked("- **Oxygen:** At the bottom it is 220 mmol/m³.\n")
        self.assertEqual(text, "- **Oxygen:** [At the bottom it is 220 mmol/m³](#1).\n")
        self.assertEqual(found, [("oxygen", "bottom", "Elliott Bay")])

    def test_a_mark_is_about_the_water_asked_about(self, *_):
        _, found = self.marked("Hood Canal has 9 °C, a low temperature. The tide is at 3 feet. "
                               "Drifters reach Port Madison after 24 hours.")
        self.assertEqual([water for *_, water in found],
                         ["Hood Canal", "Elliott Bay", "Elliott Bay"])

    def test_a_water_named_beside_a_value_shows_the_same_there(self, *_):
        # Issue 258: "this area is also salty" showed only where the area is
        text, found = self.marked(
            "The salinity in Elliott Bay is 29.5 psu. Hood Canal is also salty, and so is "
            "**Dabob Bay**. Near Port Madison it is fresher. Hood Canal is a fjord.")
        self.assertIn("[Hood Canal](#2) is also salty, and so is [**Dabob Bay**](#3)", text)
        self.assertIn("Near Port Madison it is fresher. Hood Canal is a fjord.", text)
        self.assertEqual(found, [("salt", "surface", "Elliott Bay"), ("salt", "surface", "Hood Canal"),
                                 ("salt", "surface", "Dabob Bay")])
        # Beside a value in the same sentence, and at its depth
        text, found = self.marked("At the [bottom the oxygen is 220 mmol/m³](#1), more than in "
                                  "Hood Canal.")
        self.assertEqual(found, [])
        unmarked = Unmarked([{"id": 1, **scenes.scene_of("oxygen@bottom; Elliott Bay")}], {}, [])
        events = [*unmarked.feed("At the [bottom the oxygen is 220 mmol/m³](#1), more than in "
                                 "Hood Canal."), *unmarked.finish()]
        self.assertIn("more than in [Hood Canal](#2).", "".join(e.get("text", "") for e in events))
        [scene] = [e["scene"] for e in events if "scene" in e]
        self.assertEqual((scene["layer"], scene["level"], scene["water"]),
                         ("oxygen", "bottom", "Hood Canal"))
        # Not what the answer shows nothing of, nor the past
        for text in ("Hood Canal is salty.", "The salinity is 29.5 psu. In 2019 Hood Canal was salty."):
            self.assertNotIn("[Hood Canal]", self.marked(text)[0], text)

    def test_other_sentences_are_left_as_they_are(self, *_):
        for text in ("Plankton is scarce.", "It is [9 °C warm](#1) today.", "It has 3 rivers.",
                     "A sample had 30 psu, salty for 2022.",
                     "General knowledge, not from our data: plankton needs 5 things.",
                     "Hale Passage is 9 °C cold."):
            waters = () if "Hale" in text else ("Elliott Bay",)
            self.assertEqual(self.marked(text, waters), (text, []))

    def test_a_mark_is_at_the_depth_asked_about(self, *_):
        for question, level in (("Temperature 100 m deep?", "100"), ("at 25 meters", "30"),
                                ("on the sea floor", "bottom"), ("How warm is it?", "surface"),
                                ("within 100 m away", "surface")):
            self.assertEqual(scenes.level_asked(question), level)
        for mark, level in (("temp", "100"), ("temp@surface", "surface"), ("salt@30", "30")):
            _, [scene] = scenes.Marks(level="100").feed(f"[x](show: {mark}; Elliott Bay)")
            self.assertEqual(scene["level"], level)
        _, [scene] = scenes.Marks(level="100").feed("[x](show: tide; Elliott Bay)")
        self.assertEqual(scene["layer"], "tide")
        found = [e["scene"]["level"] for text in ("It is 9 °C warm.", "The surface is 8 °C cold.")
                 for e in (lambda u: [*u.feed(text), *u.finish()])(
                     Unmarked([], {}, ["Elliott Bay"], "100")) if "scene" in e]
        self.assertEqual(found, ["100", "surface"])

    def test_a_mark_said_to_be_about_the_surface_is(self, *_):
        for text, level in (
            ("[the surface is much fresher](show: salt; Elliott Bay)", "surface"),
            ("At the surface it is [28 psu](show: salt; Elliott Bay)", "surface"),
            ("[saltier than at the surface](show: salt; Elliott Bay)", "bottom"),
            ("The surface is fresh. It is [31 psu](show: salt; Elliott Bay)", "bottom"),
            ("The surface is fresh and the bottom [31 psu](show: salt; Elliott Bay)", "bottom"),
        ):
            marks, found = scenes.Marks(level="bottom"), []
            for letter in text:
                found += marks.feed(letter)[1]
            self.assertEqual([scene["level"] for scene in found], [level], text)

        found = self.marked("While the surface salinity is 25 psu, the bottom water has 31 psu.",
                            ["Elliott Bay"], "bottom")[1]
        self.assertEqual([level for _, level, _ in found], ["surface"])

    def test_a_sentence_about_deep_water_is_shown_there(self, *_):
        """Whatever the question was about, and whether the model marked it"""
        said = "While the surface is well-oxygenated, the deep water below remains much "
        text, [found] = self.marked(f"{said}saltier at around 30.87 psu.")
        self.assertEqual(text, f"{said}[saltier at around 30.87 psu](#1).")
        self.assertEqual(found, ("salt", "bottom", "Elliott Bay"))
        for mark in ("salt", "salt@surface"):
            _, [scene] = scenes.Marks().feed(f"{said}[saltier](show: {mark}; Elliott Bay)")
            # The model's own depth comes before its wording
            self.assertEqual(scene["level"], "surface" if "@" in mark else "bottom")

    def test_the_depth_that_is_said(self, *_):
        for text, level in (
            ("the deep water below is salty", "deep"), ("deeper down it is colder", "deep"),
            ("below the surface it is colder", "deep"), ("just below the surface", None),
            ("at 30 m it is 9 °C", "30"), ("100 m deep it is 9 °C", "100"),
            ("at a depth of about 90 metres", "100"), ("at 100 feet deep", "30"),
            ("near the sea floor", "bottom"), ("falls to 220 near the bottom", "bottom"),
            ("the surface is fresher than the deep water", "surface"),
            ("fresher than the water at the bottom", None), ("saltier than at the surface", None),
            ("Deep Bay is 9 °C", None), ("with waves 2 m high and wind of 5 m/s", None),
            ("the surface is fresh and the bottom salty", "bottom"), ("it is 9 °C", None)):
            self.assertEqual(scenes.level_said(text), level, text)
        self.assertEqual(scenes.level_said("It is 9 °C", " at the surface, 10 °C deeper"), "surface")

    def cited(self):
        days = {"salt": {"units": "psu", "surface": [29.45, 29.54], "100": [30.78, 30.75],
                         "bottom": [30.87, 30.84]},
                "temp": {"units": "°C", "surface": [8.62, 8.73], "bottom": [10.31, 10.3]}}
        cited = Cited()
        tagged = cited.tag("water_report", {}, {
            "water": "Elliott Bay", "tide": {}, "depth": {}, "drifters_next_24_hours": {},
            "forecast": {"daily_means_by_level": days,
                         "first_day_surface_extremes_as_value_lat_lon": {}}})
        return cited, tagged["forecast"]["daily_means_by_level"]

    def test_values_come_with_the_id_of_their_own_map(self, *_):
        cited, days = self.cited()
        self.assertEqual(list(days["salt"]), ["units", "surface [v1]", "100 [v2]", "bottom [v3]"])
        for asked, level in (("v3", "bottom"), ("v1", "surface"), (" v2, v3", "100")):
            # However the sentence is worded
            _, [scene] = scenes.Marks(cited=cited).feed(f"Down there [it is salty](show: {asked})")
            self.assertEqual((scene["layer"], scene["level"], scene["water"]),
                             ("salt", level, "Elliott Bay"))
        text, found = scenes.Marks(cited=cited).feed("[It is salty](show: v99).")
        self.assertEqual((text, found), ("It is salty.", []))
        # An id in brackets of its own is not to be read
        self.assertEqual(scenes.Marks(cited=cited).feed("[v9] is salty [v9].")[0], " is salty.")
        # The same thing found again has the same id
        again = cited.tag("forecast_conditions", {"variable": "salt", "level": "bottom"}, {
            "water": "Elliott Bay", "average": {"now": 30.9},
            "highest_now": {"value": 31.2}, "lowest_now": {"value": 30.1}})
        self.assertEqual(again["show"], "v3")

    def test_the_numbers_tell_when_an_id_is_the_wrong_one(self, *_):
        cited, _ = self.cited()
        for phrase, level in (("30.87 psu", "bottom"), ("30.9 psu", "bottom"), ("29.5 psu", "surface"),
                              ("saltier", "surface"), ("12.34 psu", "surface")):
            _, [scene] = scenes.Marks(cited=cited).feed(f"[{phrase}](show: v1)")
            self.assertEqual(scene["level"], level, phrase)

    def test_a_forgotten_mark_is_found_by_its_number(self, *_):
        cited, _ = self.cited()
        for text, layer, level in (
            ("It is saltier, 30.78 psu.", "salt", "100"),
            ("It is saltier, 30.87 psu.", "salt", "bottom"),
            ("The water is cold but salty, with 30.84 psu.", "salt", "bottom")):
            unmarked = Unmarked([], {}, ["Hood Canal"], cited=cited)
            [scene] = [e["scene"] for e in [*unmarked.feed(text), *unmarked.finish()] if "scene" in e]
            self.assertEqual((scene["layer"], scene["level"], scene["water"]),
                             (layer, level, "Elliott Bay"), text)

    def test_a_mark_in_words_gets_what_is_known(self, *_):
        cited, _ = self.cited()
        cited.tag("river_plumes", {}, {"plumes": [
            {"river": "Willapa River", "mostly_in": ["Willapa Bay", "Washington shelf"]}]})
        for mark, shown in (("plumes; Willapa River", (None, "Willapa Bay and Washington shelf")),
                            ("salt; Elliott Bay", ("100", "Elliott Bay")),
                            ("salt@surface; Elliott Bay", ("surface", "Elliott Bay"))):
            _, [scene] = scenes.Marks(cited=cited).feed(f"[now 30.78](show: {mark})")
            self.assertEqual((scene.get("level"), scene["water"]), shown)

    def test_hours_can_follow_an_id(self, *_):
        cited, _ = self.cited()
        _, [scene] = scenes.Marks(cited=cited).feed(
            "[x](show: v1; 2026-12-23T12:00 to 2026-12-23T18:00)")
        self.assertEqual(scene["from"][:13], "2026-12-23T20")

    def test_a_mark_round_no_words_is_shown_when_there_is_no_other(self, *_):
        for mark in ("[place; Elliott Bay]", "(show: place; Elliott Bay)", "[(show: place; Elliott Bay)]"):
            marks = scenes.Marks()
            text, found = marks.feed(f"It ends there {mark}.")
            self.assertEqual((text, [s["water"] for s in found]), ("It ends there[](#1).", ["Elliott Bay"]))
            self.assertEqual(marks.feed(f"{mark} [now](show: place; Hood Canal)")[1][0]["id"], 2)

    def test_a_depth_below_the_sea_floor_is_the_bottom(self, *_):
        with patch("world.ask.scenes.fields.deepest", return_value=(47.1, -122.9, 30.0)):
            self.assertEqual(scenes.scene_of("temp@100; Budd Inlet")["level"], "bottom")
            self.assertEqual(scenes.scene_of("temp@30; Budd Inlet")["level"], "30")

    def test_a_water_with_brackets_in_its_name(self, *_):
        text = "It is [cold today](show: temp; Johnstone Strait (East)), and calm (they say)."
        for pieces in (text, [text]):
            marks, ready, found = scenes.Marks(), "", []
            for piece in pieces:
                more, new = marks.feed(piece)
                ready, found = ready + more, found + new
            self.assertEqual(ready + marks.finish(),
                             "It is [cold today](#1), and calm (they say).")
            self.assertEqual([scene["water"] for scene in found], ["Johnstone Strait (East)"])

    def test_a_mark_after_its_words_is_put_round_them(self, *_):
        cited, _ = self.cited()
        for text, expected in (
            ("The water in it is 8.62°C at the surface (show: v4) and 10.31°C at 30 m deep (show: v5).",
             "The water in it is [8.62°C at the surface](#1) and [10.31°C at 30 m deep](#2)."),
            ("It is 8.62°C at the surface [v4]. Yes.", "It is [8.62°C at the surface](#1). Yes."),
            ("The path is 85.2 km, traveled by drifter [v1](show: v1).",
             "The path is 85.2 km, [traveled by drifter](#1)."),
            ("[It is salty](show: v1) (show: v2), by drifter v7.", "[It is salty](#1), by drifter."),
        ):
            for pieces in (text, [text]):
                marks = scenes.Marks(cited=cited)
                unmarked = Unmarked(marks.scenes, {}, [], cited=cited)
                events = [e for piece in pieces for e in unmarked.feed(marks.feed(piece)[0])]
                events += [*unmarked.feed(marks.finish()), *unmarked.finish()]
                self.assertEqual("".join(e.get("text", "") for e in events), expected)

    def test_past_years_are_not_shown_as_the_forecast(self, *_):
        cited, _ = self.cited()
        for text, shown in (
            ("From 2013 to 2024 it [ranged from 10.7°C to 12.3°C](show: v4)", 0),
            ("[It averaged 8.6°C in 2015](show: temp; Elliott Bay)", 0),
            ("[8.7°C, warmer than 88.5% of late-December days since 2013](show: v4)", 1),
            ("[8.7°C, warmer than usual in 2013-2024](show: v4)", 1),
            ("Compared with 2013-2024, it was [unusually cold](show: v4)", 1),
            ("After a mild 2015 the surface [has 8.73°C](show: v4)", 1),
            ("In 2015 it was sampled [in many places](show: samples; Elliott Bay)", 1)):
            self.assertEqual(len(scenes.Marks(cited=cited).feed(text)[1]), shown, text)
        text = "The temperature went from 10.7°C in 2013 to 12.3°C in 2024."
        self.assertEqual(self.marked(text), (text, []))
        # With nothing looked up but the record it needs no years to tell, or they come later
        record = Cited()
        record.tag("ocean_history", {}, {"water": "Elliott Bay", "surface_averages": {"2015": 12.32}})
        record.tag("water_report", {}, {"error": "no"})
        for text, shown in (
            ("The mean [temperature](show: temp; Elliott Bay) peaked in 2015 at 12.32 °C.", 0),
            ("The highest temperature was 12.32 °C.", 0),
            ("[Today it is cold](show: temp; Elliott Bay).", 1),
            ("They sampled [many places](show: samples; Elliott Bay).", 1)):
            marks = scenes.Marks(cited=record)
            unmarked = Unmarked(marks.scenes, {}, ["Elliott Bay"], cited=record)
            list(unmarked.feed(marks.feed(text)[0])), list(unmarked.finish())
            self.assertEqual(len(marks.scenes), shown, text)

    def test_nothing_is_marked_inside_a_mark(self, *_):
        for text in ("The [salinity is 28.3 psu. It falls](#1) later.",
                     "The [tide peaks at 9.1 ft at 6 p.m. tonight](#1)."):
            unmarked = Unmarked([], {}, ["Elliott Bay"])
            events = [*unmarked.feed(text), *unmarked.finish()]
            self.assertEqual("".join(event.get("text", "") for event in events), text)

    def test_samples_are_points(self, *_):
        scene = scenes.scene_of("samples; Hood Canal")
        self.assertGreater(scene["casts"], 400)
        self.assertLessEqual(len(scene["points"]), scenes.MAX_POINTS)
        self.assertEqual(len(scene["depths"]), len(scene["points"]))
        self.assertTrue(all(depths and depths == sorted(set(depths))
                            for depths in scene["depths"]))

    def test_one_sample_comes_with_the_model(self, *_):
        cast = next(c for c in samples.casts() if "salt" in c.profiles and c.region)
        scene = scenes.scene_of(f"sample@salt; {cast.number}")
        sample = scene["sample"]
        self.assertEqual(scene["depths"], [sample["depths"]])
        self.assertEqual(sample["day"], cast.day)
        self.assertEqual(len(sample["measured"]), len(sample["model"]))
        # The variable is the one that the words are about
        for bottles, layer in (("NO3", "sample"), (None, "samples")):
            cast = next(c for c in samples.casts() if c.region and "salt" in c.profiles
                        and ("NO3" in c.profiles) == bool(bottles))
            _, [scene] = scenes.Marks().feed(
                f"Nitrate was [25.39 mmol N/m³ at the surface](show: sample@salt; {cast.number})")
            self.assertEqual((scene["layer"], scene.get("sample", {}).get("variable")),
                             (layer, bottles))
        for wrong in ("sample@salt; 99999999", "sample@salt; Elliott Bay"):
            self.assertIsNone(scenes.scene_of(wrong), wrong)

    def test_other_brackets_stay_and_broken_marks_leave_their_phrase(self, *_):
        for text, expected in (
            ("a [b] c", "a [b] c"), ("[x](http://y.z)", "[x](http://y.z)"),
            ("the [plume](show: plumes; Elliott", "the plume"), ("an open [bracket", "an open bracket"),
            ("no words [ (show: sample@temp; 7060) ].", "no words[](#1)."), ("nor (show: tide; x) here", "nor here"),
            ("cooler [temp@100; Hood Canal]. Yes", "cooler[](#1). Yes"),
            ("that day [show: sample@salt; 7065]", "that day"),
            ("[warm](how_usual; temp; Hood Canal) now", "warm now"),
            ("cut off (show: ti", "cut off"), ("a (see b) c (s", "a (see b) c (s"),
        ):
            marks = scenes.Marks()
            ready = "".join(marks.feed(letter)[0] for letter in text)
            self.assertEqual(ready + marks.finish(), expected)


class SampleTests(SimpleTestCase):
    def test_measured_values_by_depth(self):
        result = tools.run("real_samples", {"water": "Hood Canal", "variable": "oxygen",
                                            "first_year": 2015, "last_year": 2016})
        self.assertEqual(set(result["by_year"]), {"2015", "2016"})
        deep, shallow = (result["by_depth"]["oxygen"][b] for b in ("20-60 m", "0-5 m"))
        self.assertLess(deep["measured_mean"], shallow["measured_mean"])
        self.assertIn("2016", result["newest_cast"]["date"])

    def test_samples_against_the_model(self):
        with patch("world.ask.tools._now_and_measured", return_value=None):
            result = tools.run("samples_against_model", {
                "water": "Puget Sound", "year": 2014, "calendar_month": 10})
        self.assertEqual(result["how_many"], sum(
            int(share.split()[0]) for share in result["model_was"].values()))
        self.assertIn(" samples from October 2014.", result["for_example"])
        self.assertTrue(all("October 2014" in s["taken"] for s in result["samples"]))
        self.assertEqual(len({s["id"] for s in result["samples"]}), len(result["samples"]))

    def test_the_nearest_sample_stands_in_for_none(self):
        result = tools.run("samples_against_model", {
            "water": "Elliott Bay", "year": 2014, "calendar_month": 12})
        self.assertEqual(result["samples_then"], "none")
        self.assertRegex(result["nearest_in_time"]["taken"], "201[45]")

    def test_a_sample_for_every_variable(self):
        with patch("world.ask.tools._now_and_measured", return_value=None):
            result = tools.run("samples_against_model", {"water": "Hood Canal", "variable": "all"})
        self.assertEqual(list(result), samples.VARIABLES)
        self.assertIn("(show: sample@oxygen; ", result["oxygen"]["mark"])

    def test_words_fit_the_record(self):
        """`CLOSE` is what half and three quarters of all casts keep within"""
        for variable, limits in samples.CLOSE.items():
            off = [o for c in samples.casts() if (o := samples.off_by(c, variable)) is not None]
            for limit, share in zip(limits, (0.5, 0.75)):
                self.assertAlmostEqual(sum(o <= limit for o in off) / len(off), share, delta=0.03)

    def test_counts_only_the_samples_with_the_variable(self):
        found = tools.run("real_samples", {"water": "Hood Canal", "variable": "DIC"})
        having = [c for c in samples.casts_in(tools._water("Hood Canal")[1]) if "DIC" in c.profiles]
        self.assertEqual((found["casts"], found["last"]), (len(having), having[-1].day))
        self.assertIn("nobody took samples of DIC", tools.run("real_samples", {
            "water": "Johnstone Strait (East)", "variable": "DIC"})["error"])

    def test_says_when_there_are_none(self):
        result = tools.run("real_samples", {"water": "Elliott Bay", "first_year": 2013,
                                            "last_year": 2013, "variable": "gold"})
        self.assertIn("variable must be", result["error"])
        self.assertIn("nobody took samples", tools.run("real_samples", {"water": "Budd Inlet",
                      "first_year": 2020, "last_year": 2020, "calendar_month": 5})["error"])


class PatienceTests(SimpleTestCase):
    def test_a_long_wait_has_signs_of_life(self):
        def slow():
            time.sleep(0.2)
            yield {"a": 1}

        def broken():
            yield {"a": 1}
            raise gemini.Busy("too busy", 503)

        with patch.object(gemini, "STILL_HERE_SECONDS", 0.05):
            pieces = list(gemini._with_signs_of_life(slow()))
            self.assertIsNone(pieces[0])
            self.assertEqual(pieces[-1], {"a": 1})
            with self.assertRaises(gemini.Busy):
                list(gemini._with_signs_of_life(broken()))


NOW = datetime(2026, 12, 26, 20, 30, tzinfo=UTC)
NDBC = """\
#STN       LAT      LON  YYYY MM DD hh mm WDIR WSPD   GST WVHT  DPD APD MWD   PRES  PTDY  ATMP  WTMP  DEWP  VIS   TIDE
#text      deg      deg   yr mo day hr mn degT  m/s   m/s   m   sec sec degT   hPa   hPa  degC  degC  degC  nmi     ft
46088    48.332 -123.179 2026 12 26 20 00  80   3.0   4.0  0.2   MM  MM  MM 1010.0  +0.1   7.0   9.8   5.0   MM     MM
46267    48.171 -123.600 2026 12 26 12 00  MM    MM    MM  0.9   12 6.0 280     MM    MM    MM   9.9    MM   MM     MM
46087    48.493 -124.727 2026 12 26 20 00  80   3.0   4.0   MM   MM  MM  MM 1010.0  +0.1   7.0    MM   5.0   MM     MM
"""
PROFILES = """\
cast_start_time,depth,sea_water_temperature,sea_water_temperature_qc_aggregate,\
sea_water_practical_salinity,sea_water_practical_salinity_qc_aggregate,\
mass_concentration_of_oxygen_in_sea_water,mass_concentration_of_oxygen_in_sea_water_qc_aggregate
UTC,m,degree_C,1,PSU,1,mg * L^-1,1
2026-12-26T15:00:09Z,10.0,10.9,1,30.5,1,6.4,1
2026-12-26T15:00:09Z,12.0,10.8,1,30.6,1,6.4,1
2026-12-26T15:00:09Z,30.0,10.7,1,99.0,4,6.0,1
2026-12-26T19:00:09Z,10.0,NaN,9,NaN,9,NaN,9
"""


@patch("world.ask.buoys.timezone.now", return_value=NOW)
class BuoyTests(SimpleTestCase):
    def setUp(self):
        buoys._kept.clear()

    def buoy(self, name):
        return next(buoy for buoy in buoys.BUOYS if buoy.name.startswith(name))

    @responses.activate
    def test_reads_only_what_is_measured_and_recent(self, _):
        responses.get(buoys.NEWEST, body=NDBC)
        found = buoys.reading_of(self.buoy("New Dungeness"))
        self.assertEqual(found.values, {"temp": {1: 9.8}})
        self.assertEqual(found.at, datetime(2026, 12, 26, 20, tzinfo=UTC))
        # Hours old, without a value, and not in the list
        for silent in ("Angeles Point", "Neah Bay", "Halibut Bank"):
            self.assertIsNone(buoys.reading_of(self.buoy(silent)), silent)
        self.assertEqual(len(responses.calls), 1)

    @responses.activate
    def test_the_last_profile_that_got_up_here(self, _):
        responses.get(f"{buoys.NANOOS}/griddap/orca_hydro_pointwells.csv", body=PROFILES)
        found = buoys.reading_of(self.buoy("Point Wells"))
        self.assertEqual(found.at, datetime(2026, 12, 26, 15, 0, 9, tzinfo=UTC))
        self.assertEqual(found.values, {
            "temp": {10: 10.9, 30: 10.7}, "salt": {10: 30.5}, "oxygen": {10: 200, 30: 187.5}})

    @responses.activate
    def test_a_feed_that_is_down_is_no_error(self, _):
        responses.get(buoys.NEWEST, status=503)
        self.assertEqual(buoys.readings([self.buoy("New Dungeness")]), [])
        # Nor is it asked again at once
        buoys.readings([self.buoy("New Dungeness")])
        self.assertEqual(len(responses.calls), 1)

    def test_the_model_between_its_depths(self, _):
        model = {0.0: 9.0, 10.0: 10.0, 22.0: 11.0}
        self.assertEqual(buoys.at_depth(model, 5), 9.5)
        self.assertEqual(buoys.at_depth(model, 22.5), 11)
        self.assertIsNone(buoys.at_depth(model, 30))

    def test_compares_briefly(self, _):
        buoy = self.buoy("Point Wells")
        reading = buoys.Reading(NOW, {"temp": {3: 9.0, 10: 9.4, 30: 9.9}, "salt": {3: 30.1}})
        with patch("world.ask.tools._cells", return_value=("Main Basin", (), None)), \
                patch("world.ask.tools.fields.latest"), \
                patch("world.ask.tools.buoys.buoys_in"), \
                patch("world.ask.tools.buoys.cell_of"), \
                patch("world.ask.tools.buoys.readings", return_value=[(buoy, reading)]), \
                patch("world.ask.tools.buoys.forecast_at", return_value={0.0: 9.2, 40.0: 9.2}):
            result = tools.run("live_buoys", {"water": "Main Basin"})
        [found] = result["buoys"]
        self.assertEqual([(row["metres_deep"], row["liveocean_is"])
                          for row in found["compared"]["temp"]["by_depth"]],
                         [(3, "about the same"), (30, "0.7 lower")])
        self.assertEqual(found["compared"]["salt"]["by_depth"][0]["liveocean_is"], "20.9 lower")
        # For the page: where it is, and its shallowest values
        [on_map] = result[tools.BUOYS_ON_MAP]
        self.assertEqual((on_map["name"], on_map["lat"], on_map["lng"], on_map["at"]),
                         (buoy.name, buoy.lat, buoy.lon, NOW.isoformat()))
        self.assertEqual(on_map["values"][0],
                         {"variable": "temp", "deep": 3, "measured": 9.0, "model": 9.2})
        # The model's value can be shown, at the depth of the map nearest to it
        cited = Cited()
        cited.tag("live_buoys", {}, result)
        self.assertEqual([(view.layer, view.level) for view in cited.views.values()],
                         [("temp", "surface"), ("temp", "30"), ("salt", "surface")])

    def test_where_they_are_is_for_the_page_only(self, _):
        on_map = {"name": "Point Wells buoy", "lat": 47.761}
        found = [{"water": "Main Basin", tools.BUOYS_ON_MAP: [on_map]}, {"error": "None"}]
        self.assertEqual(list(gemini._for_the_reader(found)), [{"buoys": [on_map]}])
        self.assertEqual(found, [{"water": "Main Basin"}, {"error": "None"}])

    def test_only_for_a_question_about_now(self, _):
        for question, about_now in {
                "How is Bellingham Bay?": True, "How warm is it today?": True,
                "How warm is it over the next 12 hours?": True,
                "How warm is it tomorrow?": False, "How warm was it in March 2019?": False}.items():
            self.assertEqual(is_now(time_asked(question, NOW), NOW), about_now, question)

    def test_are_looked_up_with_the_water(self, _):
        def looked_up(question, has_buoys=True):
            with patch("world.ask.gemini.in_full", return_value=None), \
                    patch("world.ask.gemini.tools.has_buoys", return_value=has_buoys), \
                    patch("world.ask.gemini.timezone.now", return_value=NOW), \
                    patch("world.ask.gemini._look_up", side_effect=StopIteration):
                names = []
                try:
                    for event in gemini.answer([{"role": "user", "text": question}]):
                        names.append(event["tool"]["name"])
                except RuntimeError:
                    pass
                return names

        self.assertEqual(looked_up("How is Bellingham Bay?"), ["water_report", "live_buoys"])
        self.assertEqual(looked_up("How is Bellingham Bay?", False), ["water_report"])
        self.assertEqual(looked_up("How will Bellingham Bay be tomorrow?"), ["water_report"])


@patch("world.ask.scenes._forecast_hours", return_value=(NOW, NOW + timedelta(hours=72)))
class SectionTests(SimpleTestCase):
    """The lines are fixed; the water along them is made up here"""

    def run_tool(self, about=True, **arguments):
        at = lines.Stations(np.array([0.0, 1.0, 2.0, 3.0]), np.arange(4), np.array([1, 1, 1, 1]))
        by_level = {0.0: np.array([20.0, 21, 22, 23]), 20.0: np.array([np.nan, 30.0, 30, 30]),
                    np.inf: np.array([25.0, 31, 32, 31])}
        found = (0, at, np.array([10.0, 40, 60, 30]), by_level) if about else None
        with patch("world.ask.tools._cells", return_value=("Hood Canal", {1: ()}, None)), \
                patch("world.ask.tools.fields.latest"), \
                patch("world.ask.tools.fields.section_steps", return_value=[NOW]), \
                patch("world.ask.tools.lines.section_now", return_value=found):
            return tools.run("cross_section", {"water": "Hood Canal", **arguments})

    def test_lines_fit_the_page(self, _):
        self.assertEqual(len(lines.BY_ID), len(lines.LINES))
        for line in lines.LINES:
            # Its ids are read in marks, and it can hold eight points
            self.assertRegex(line.id, r"^[a-z-]+$")
            self.assertTrue(2 <= len(line.points) <= 8, line.id)
            self.assertLess(line.points[0][1], line.points[-1][1], line.id)
            for water in line.waters:
                find_water(water)

    def test_tells_what_lies_below(self, _):
        result = self.run_tool(way="along")
        self.assertEqual((result["line_id"], result["starts_at"]), ("hood-canal-along", "Lynch Cove"))
        self.assertEqual(result["highest"], {
            "value": 32.0, "metres_deep": 60, "km_from_the_start": 2, "in": regions()[0]["name"]})
        self.assertEqual(result["lowest"]["metres_deep"], 0)
        self.assertEqual(result["bottom_minus_surface"], 8.25)

    def test_is_short_and_from_shore_to_shore_unless_it_is_to_go_along(self, _):
        # A channel from south to north, eight cells wide
        axes = np.linspace(47.0, 47.4, 41), np.linspace(-123.1, -122.9, 41)
        is_sea = np.zeros((41, 41), bool)
        is_sea[5:35, 16:24] = True
        cells = np.flatnonzero(is_sea)
        row, col = np.divmod(cells, 41)
        grid = {"axes": axes, "shape": (41, 41), "cells": cells, "lat": axes[0][row],
                "lon": axes[1][col], "water": np.ones(cells.size, int)}
        deep = np.where((row == 20) & (col == 19), 50.0, 20.0)
        for cached in (lines.stations, lines._across):
            cached.cache_clear()
            self.addCleanup(cached.cache_clear)
        with patch("world.ask.lines.fields.grid", return_value=grid), \
                patch("world.ask.lines.fields.depths", return_value=deep):
            line = lines.line_for("A fjord", {1: ()})
            # A mark has only its id
            self.assertEqual(lines.by_id(line.id), line)
            self.assertLess(lines.stations(line).km[-1], 4)
            self.assertEqual(line.ends, ("the west shore", "the east shore"))
            self.assertLess(line.points[0][1], line.points[1][1])
            self.assertEqual(lines.line_for("Hood Canal", {1: ()}, "along").id, "hood-canal-along")
        self.assertIsNone(lines.by_id("no such line"))

    def test_values_lie_on_the_line_between_levels_and_end_at_the_floor(self, _):
        [row] = lines.profiles({0.0: np.array([10.0]), 20.0: np.array([20.0]),
                                np.inf: np.array([30.0])}, np.array([40.0]), [0, 10, 30, 50])
        np.testing.assert_allclose(row, [10, 15, 25, np.nan])

    def test_without_them_says_so(self, _):
        self.assertIn("no cross-sections", self.run_tool(about=False)["error"])

    def test_a_mark_shows_the_line_that_was_looked_up(self, _):
        cited = Cited()
        result = {**self.run_tool(), "line_id": "juan-de-fuca-across"}
        tagged = cited.tag("cross_section", {"variable": "oxygen"}, result)
        for mark in (tagged["show"], "section@oxygen; Strait of Juan de Fuca"):
            _, [scene] = scenes.Marks(cited=cited).feed(f"[It is layered](show: {mark})")
            self.assertEqual((scene["layer"], scene["variable"], scene["ends"]),
                             ("section", "oxygen", ["Port Angeles", "Victoria"]), mark)
        self.assertIsNone(scenes.scene_of("section@gold; Hood Canal"))

    def test_which_questions_ask_for_one(self, _):
        for question, variable in {
                "Is Hood Canal layered?": "salt", "Show an oxygen cross-section": "oxygen",
                "How deep does the warm water go?": "temp"}.items():
            self.assertTrue(lines.ASKED.search(question), question)
            self.assertEqual(scenes.variable_asked(question), variable)
        for question in ("How deep is Hood Canal?", "How warm is it?"):
            self.assertFalse(lines.ASKED.search(question), question)
        for question, is_along in {
                "Show a cross-section along Hood Canal": True, "The whole length of it": True,
                "Show me a cross section of Hood Canal": False,
                "Show me a short cross section across it, not this long one": False}.items():
            self.assertEqual(bool(lines.ALONG_ASKED.search(question)), is_along, question)
