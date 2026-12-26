from django.core.management.base import BaseCommand, CommandError

from world.archive import archive_forecast, parse_time
from world.models import DriftForecast, LiveOceanDrifterForecast
from world.upstream import download_json, upstream_version

# The daily forecasts. (The Willapa 2025 one is a single, fixed simulation.)
SOURCES = [
    ("PS_tracks.json", "PS_times.json"),
    ("wgh0_tracks.json", "wgh0_times.json"),
]
DAILY = [tracks for tracks, _ in SOURCES]


class Command(BaseCommand):
    help = ("Keeps LiveOcean's latest drifter forecasts in the archive. Does "
            "nothing for one that is already there, so it can run often.")

    def add_arguments(self, parser):
        parser.add_argument(
            "--from-cache", action="store_true",
            help="instead, archive the past forecasts that the website's "
                 "cache (LiveOceanDrifterForecast) still holds")

    def handle(self, *args, **options):
        if options["from_cache"]:
            self.archive_cache()
            return

        failed = []
        for tracks_filename, times_filename in SOURCES:
            # One forecast's trouble must not cost us the other
            try:
                self.archive_latest(tracks_filename, times_filename)
            except Exception as error:
                failed.append(f"{tracks_filename}: {error}")
        if failed:
            raise CommandError("; ".join(failed))

    def archive_latest(self, tracks_filename, times_filename):
        version = upstream_version(tracks_filename, times_filename)
        if version and DriftForecast.objects.filter(
                tracks_filename=tracks_filename,
                upstream_version=version).exists():
            self.stdout.write(f"{tracks_filename}: already archived")
            return
        forecast = archive_forecast(
            tracks_filename, download_json(tracks_filename),
            download_json(times_filename), version or "")
        self.stdout.write(f"archived {forecast}")

    def archive_cache(self):
        names = LiveOceanDrifterForecast.objects.filter(
            tracks_filename__in=DAILY).order_by("date_of_query")
        for name in list(names.values_list("name", flat=True)):
            # One at a time: each is several MB
            cached = LiveOceanDrifterForecast.objects.get(name=name)
            try:
                start = parse_time(cached.times[0]["t"][0])
                if DriftForecast.objects.filter(
                        tracks_filename=cached.tracks_filename,
                        start=start).exists():
                    continue
                forecast = archive_forecast(
                    cached.tracks_filename, cached.drifters_forecast,
                    cached.times, cached.upstream_version)
            except (ValueError, KeyError, IndexError, TypeError) as error:
                self.stderr.write(f"skipped {name}: {error}")
                continue
            self.stdout.write(f"archived {forecast}")
