from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

from django.core.management.base import BaseCommand, CommandError

from world import model_notes
from world.model_topics import TOPICS
from world.models import ModelNote


class Command(BaseCommand):
    help = ("Has Claude read LiveOcean's code and this website's, and keeps how each thing on "
            "the pages is worked out, for the assistant. Only what has changed since is written "
            "again. Needs `claude` and `gh` on this computer, both signed in.")

    def add_arguments(self, parser):
        parser.add_argument("topics", nargs="*", metavar="topic",
                            help=f"only these: {', '.join(TOPICS)}")
        parser.add_argument("--check", action="store_true",
                            help="only say which notes are missing or out of date")
        parser.add_argument("--compare", action="store_true",
                            help="look for contradictions also if there was nothing to write")
        parser.add_argument("--force", action="store_true", help="also what has not changed")
        parser.add_argument("--model", default="opus", help="Claude's (default: opus)")
        parser.add_argument("--jobs", type=int, default=4, help="notes at the same time")
        # Not in this repository: its tests and type check would take the clone
        # of the website for a part of it
        parser.add_argument("--workspace", type=Path,
                            default=Path.home() / ".cache" / "liveocean-model-code",
                            help="where the repositories are cloned (default: %(default)s)")

    def handle(self, *args, **options):
        if unknown := set(options["topics"]) - set(TOPICS):
            raise CommandError(f"no such topic: {', '.join(sorted(unknown))}")
        folder = options["workspace"].resolve()
        try:
            commits = model_notes.workspace(folder)
        except model_notes.NoteError as error:
            raise CommandError(str(error))
        if not (runs := model_notes.forecast_runs(folder)):
            raise CommandError("LiveOcean's daily runs were not found in its crontabs")
        self.stdout.write(f"the forecast is {', '.join(runs)}")

        notes = ModelNote.objects.in_bulk()
        due = [topic for topic in options["topics"] or TOPICS
               if options["force"] or topic not in notes
               or not model_notes.is_current(folder, notes[topic])]
        self.stdout.write(f"to write: {', '.join(due) or 'nothing'}")
        if options["check"]:
            return

        self.failed: list[str] = []
        model, jobs = options["model"], options["jobs"]
        self.keep(jobs, {topic: (model_notes.write_note, topic, folder, commits, model)
                         for topic in due})
        # Of topics that are no more
        ModelNote.objects.exclude(topic__in=TOPICS).delete()
        if due or options["compare"]:
            self.compare(folder, commits, model, jobs)
        if self.failed:
            raise CommandError(f"failed: {', '.join(self.failed)}")

    def compare(self, folder, commits, model, jobs):
        """Notes that contradict each other are looked at again"""
        notes = {note.topic: {key: getattr(note, key) for key in model_notes.SCHEMA["properties"]}
                 for note in ModelNote.objects.all()}
        try:
            doubts = model_notes.contradictions(notes, folder, model)
        except model_notes.NoteError as error:
            self.failed.append("comparing the notes")
            self.stderr.write(f"comparing the notes: {error}")
            return
        self.stdout.write(f"contradicted by other notes: {', '.join(doubts) or 'none'}")
        self.keep(jobs, {
            topic: (model_notes.review_note, topic, notes[topic], folder, commits, model, found)
            for topic, found in doubts.items()})

    def keep(self, jobs, calls):
        """The notes that several calls make, at the same time"""
        with ThreadPoolExecutor(jobs) as pool:
            writing = {pool.submit(*call): topic for topic, call in calls.items()}
            for done in as_completed(writing):
                topic = writing[done]
                # One note's trouble must not cost us the others
                try:
                    note, corrections = done.result()
                except Exception as error:
                    self.failed.append(topic)
                    self.stderr.write(f"{topic}: {error}")
                    continue
                ModelNote.objects.update_or_create(topic=topic, defaults=note)
                self.stdout.write(f"{topic}: {len(note['sources'])} sources; corrected by "
                                  f"the second reading: {len(corrections)}")
                for correction in corrections:
                    self.stdout.write(f"  - {correction}")
