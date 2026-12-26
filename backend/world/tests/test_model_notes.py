from io import StringIO
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest.mock import patch

import numpy as np
from django.core.management import CommandError, call_command
from django.test import SimpleTestCase, TestCase

from world import model_notes
from world.ask import tools
from world.ask.cited import Cited
from world.ask.gemini import OTHER_SUBJECTS
from world.ask.scenes import FIELDS, OTHERS
from world.model_topics import TOPICS
from world.models import ModelNote

RULE = {"inside": "Half is buried.", "elsewhere": "None is buried."}
PLACE = {"what": "Burial", "forecast": RULE,
         "record": {"inside": "None is buried.", "elsewhere": "None is buried."},
         "boxes": [{"south": 47, "north": 48, "west": -123, "east": -122}]}
FOUND = {
    "summary": "Worked out in steps.", "text": "Algae make it.", "details": "", "versions": "",
    "limits": "", "places": [PLACE],
    "ingredients": [{"what": "Algae", "does": "raises", "how": "They grow.",
                     "comes_from": "the model itself"}],
    "sources": [{"says": f"claim {n}", "path": "LO_roms_user/x/fennel.h", "quote": quote}
                for n, quote in enumerate(["rate = 2", "bury = 0.5", "END IF"])]}
COMMITS = dict.fromkeys(model_notes.REPOS, "abc")


class NoteTests(SimpleTestCase):
    def setUp(self):
        folder = TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.write("LO_roms_user/x/fennel.h", "x\n   rate  =  2\nbury = 0.5\nEND IF\n")
        self.write("LO/driver/crontabs/klone.txt",
                   "# run.py -g old -t t0 -x x1 -r forecast\n"
                   "00 03 * * * run.py -g cas7 -t t2 -x x11b -r forecast\n")

    def write(self, path, text):
        file = self.folder / path
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(text)

    def test_which_runs_are_the_forecast(self):
        self.assertEqual(model_notes.forecast_runs(self.folder), ["cas7_t2_x11b"])

    def test_a_good_note_has_no_problems(self):
        self.assertEqual(model_notes.problems(FOUND, self.folder), [])

    def test_two_rules_can_hold_in_the_same_area(self):
        west = {"south": 47, "north": 48, "west": -124, "east": -123}
        place = {**PLACE, "boxes": [*PLACE["boxes"], west]}
        self.assertEqual(model_notes.problems(
            {**FOUND, "places": [place, {**place, "what": "Light"}]}, self.folder), [])

    def test_finds_what_is_wrong(self):
        source = FOUND["sources"][0]
        for change, message in (
            ({"sources": [*FOUND["sources"], {**source, "quote": "rate = 3"}]}, "not on any line"),
            ({"sources": [*FOUND["sources"], {**source, "path": "LO/none.py"}]}, "no file"),
            ({"sources": [*FOUND["sources"], {**source, "path": "../../etc/passwd"}]}, "no file"),
            ({"sources": FOUND["sources"][:1]}, "at least 3"),
            ({"text": "It is bury_region."}, "bury_region"),
            ({"places": [{**PLACE, "boxes": []}]}, "no box"),
            ({"places": [PLACE, {**PLACE, "boxes": [
                {"south": 47.5, "north": 49, "west": -124, "east": -123}]}]}, "one place"),
            ({"places": [{**PLACE, "boxes": [
                {"south": 48, "north": 47, "west": -123, "east": -122}]}]}, "not a box"),
        ):
            with self.subTest(message):
                self.assertIn(message, "; ".join(
                    model_notes.problems({**FOUND, **change}, self.folder)))

    def test_is_corrected_and_read_a_second_time(self):
        wrong = {**FOUND, "text": "It is bury_region."}
        with patch("world.model_notes._ask_claude", side_effect=[
                wrong, FOUND, {**FOUND, "summary": "Better.", "corrections": ["Why."]}]) as ask:
            note, corrections = model_notes.write_note("oxygen", self.folder, COMMITS, "opus")
        self.assertIn("bury_region", ask.call_args_list[1].args[0])
        self.assertIn("Do not trust it", ask.call_args_list[2].args[0])
        self.assertEqual((note["summary"], corrections), ("Better.", ["Why."]))
        self.assertEqual(note["sources"][0]["url"],
                         "https://github.com/parkermac/LO_roms_user/blob/abc/x/fennel.h#L2")

    def test_which_notes_contradict_each_other(self):
        with patch("world.model_notes._ask_claude", return_value={"contradictions": [
                {"what": "Both fade.", "wrong_in": ["tide", "nonsense"]}]}):
            self.assertEqual(model_notes.contradictions({"tide": FOUND}, self.folder, "opus"),
                             {"tide": ["Both fade."]})

    def test_is_out_of_date_when_the_code_or_the_run_changes(self):
        note = ModelNote(topic="oxygen", fingerprint=model_notes.fingerprint(
            self.folder, "oxygen", ["LO_roms_user/x/fennel.h"]))
        self.assertTrue(model_notes.is_current(self.folder, note))
        self.write("LO/other.py", "new")
        self.assertTrue(model_notes.is_current(self.folder, note))
        self.write("LO/driver/crontabs/klone.txt", "run.py -g cas8 -t t2 -x x12 -r forecast\n")
        self.assertFalse(model_notes.is_current(self.folder, note))


class CommandTests(TestCase):
    doubts: dict[str, list[str]] = {}

    def run_command(self, *args, **write):
        out = StringIO()
        with (patch("world.model_notes.workspace", return_value=COMMITS),
              patch("world.model_notes.forecast_runs", return_value=["cas7_t2_x11b"]),
              patch("world.model_notes.contradictions", return_value=self.doubts),
              patch("world.model_notes.review_note", return_value=(
                  {**FOUND, "summary": "Settled."}, [])) as self.review,
              patch("world.model_notes.write_note", **write) as written):
            try:
                call_command("explain_model", *args, stdout=out, stderr=out)
            finally:
                self.written = sorted(call.args[0] for call in written.call_args_list)
        return out.getvalue()

    def test_writes_only_what_is_due(self):
        with patch("world.model_notes.forecast_runs", return_value=["cas7_t2_x11b"]):
            mark = {topic: model_notes.fingerprint(Path("/none"), topic, []) for topic in TOPICS}
        with patch("world.model_notes.fingerprint", lambda folder, topic, paths: mark[topic]):
            note = {**FOUND, "fingerprint": mark["oxygen"]}
            self.run_command("oxygen", return_value=(note, ["One thing."]))
            self.assertEqual(self.written, ["oxygen"])
            self.run_command("oxygen", return_value=(note, []))
            self.assertEqual(self.written, [])
            self.assertNotIn("oxygen,", self.run_command("--check"))
            self.assertEqual(self.written, [])

    def test_one_failure_does_not_cost_the_others(self):
        def write(topic, *_):
            if topic == "tide":
                raise model_notes.NoteError("no")
            return dict(FOUND), []

        with self.assertRaisesMessage(CommandError, "failed: tide"):
            self.run_command("tide", "oxygen", side_effect=write)
        self.assertEqual([note.topic for note in ModelNote.objects.all()], ["oxygen"])


    def test_what_other_notes_contradict_is_looked_at_again(self):
        self.doubts = {"tide": ["Not so."]}
        self.run_command("tide", "oxygen", side_effect=lambda *_: (dict(FOUND), []))
        self.assertEqual(self.review.call_args.args[-1], ["Not so."])
        self.assertEqual({note.topic: note.summary for note in ModelNote.objects.all()},
                         {"tide": "Settled.", "oxygen": "Worked out in steps."})


class TopicTests(SimpleTestCase):
    def test_everything_on_the_pages_is_explained(self):
        covered = {name for topic in TOPICS.values() for name in topic.covers}
        shown = {*FIELDS, *OTHERS, *tools._FUNCTIONS} - {"how_it_is_worked_out"}
        self.assertEqual(shown - covered, set())
        self.assertEqual(covered - shown, set())

    def test_such_a_question_is_not_answered_by_a_report_on_the_water(self):
        for question in ("How large are the grid cells in Hood Canal?",
                         "How is oxygen in Hood Canal calculated?",
                         "How does the model handle Budd Inlet?"):
            self.assertTrue(OTHER_SUBJECTS.search(question), question)
        self.assertFalse(OTHER_SUBJECTS.search("How is Hood Canal today?"))


class LookUpTests(TestCase):
    """A row of ten cells, of which the western five are in the box"""

    def setUp(self):
        lat, lon = np.array([47.5, 47.505]), np.linspace(-123.045, -122.955, 10)
        self.grid = {"lat": np.full(10, 47.5), "lon": lon, "area": np.ones(10),
                     "row": np.zeros(10, int), "col": np.arange(10), "axes": (lat, lon)}
        for patched in (patch("world.ask.fields.grid", lambda: self.grid),
                        patch("world.ask.how.rivers_near", return_value=[{"river": "Test River"}])):
            patched.start()
            self.addCleanup(patched.stop)
        ModelNote.objects.create(topic="oxygen", **{
            **FOUND, "details": "Two a day.",
            "sources": [{**source, "url": "https://x"} for source in FOUND["sources"]]})

    def explain(self, first, last, **arguments):
        inside = np.zeros(10, bool)
        inside[first:last] = True
        with (patch("world.ask.tools._water", return_value=("Test Bay", lambda region: True)),
              patch("world.ask.fields.cells_in", return_value=inside)):
            return tools.run("how_it_is_worked_out",
                             {"about": "oxygen", "water": "Test Bay", **arguments})

    def test_says_which_rules_hold_in_a_water(self):
        def rule(*cells):
            [found] = self.explain(*cells)["in_this_water"]["rules_that_depend_on_the_place"]
            return found

        self.assertEqual(rule(5, 10)["forecast"], "Half is buried.")
        self.assertEqual(rule(5, 10)["record"], "None is buried.")
        self.assertEqual(rule(0, 5)["forecast"], "None is buried.")
        self.assertEqual(rule(0, 10)["part_of_this_water"], "50%")
        self.assertEqual(rule(0, 10)["in_that_part"]["forecast"], "Half is buried.")

    def test_how_finely_the_model_sees_a_water(self):
        found = self.explain(0, 10)["in_this_water"]
        self.assertEqual((found["cells"], found["rivers_nearby"]), (10, ["Test River"]))
        self.assertIn("Only a few cells", found["note"])

    def test_the_size_of_the_cells_comes_with_the_grid_to_show(self):
        for cells, key in ((10, "metres_across_a_cell"), (0, "cells")):
            cited = Cited()
            found = self.explain(0, cells)
            found["in_this_water"]["water"] = "Elliott Bay"
            here = cited.tag("how_it_is_worked_out", {}, found)["in_this_water"]
            self.assertIn(f"{key} [v1]", here)
            self.assertEqual(cited.mark("v1", ""), "grid; Elliott Bay; ")

    def test_a_water_that_the_model_does_not_have(self):
        found = self.explain(0, 0)["in_this_water"]
        self.assertEqual((found["water"], found["cells"]), ("Test Bay", 0))

    def test_details_only_when_asked(self):
        self.assertNotIn("details", self.explain(0, 5))
        self.assertEqual(self.explain(0, 5, in_detail=True)["details"], "Two a day.")

    def test_without_a_water_or_a_note(self):
        found = tools.run("how_it_is_worked_out", {"about": "oxygen"})
        self.assertEqual(found["differs_by_place"][0]["what"], "Burial")
        self.assertEqual(found["sources"][0], {"title": "claim 0", "url": "https://x"})
        self.assertIn("no note", tools.run("how_it_is_worked_out", {"about": "tide"})["error"])
        self.assertIn("must be one of", tools.run("how_it_is_worked_out", {"about": "x"})["error"])
