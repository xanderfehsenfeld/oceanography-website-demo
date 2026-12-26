from django.contrib.gis.db import models
from django.contrib.postgres.fields import ArrayField
from django.forms.models import model_to_dict


class LiveOceanDrifterForecast(models.Model):
    """The latest drifter forecast as LiveOcean publishes it, kept so the
    website does not have to wait for LiveOcean. The history is in
    DriftForecast."""

    name = models.CharField(max_length=200, primary_key=True)
    date_of_query = models.DateField("Date of query")
    drifters_forecast = models.JSONField("JSON Response")
    tracks_filename = models.CharField("Tracks file name", max_length=50)

    times = models.JSONField("Times")

    # The upstream files' ETags when they were downloaded, to tell when a
    # newer forecast has been uploaded
    upstream_version = models.CharField(
        "Upstream version", max_length=200, blank=True, default="")
    checked_at = models.DateTimeField(
        "When upstream was last checked", null=True, blank=True)

    def toJSON(self):
        return model_to_dict(self, exclude=["upstream_version", "checked_at"])


class DriftForecast(models.Model):
    """One archived drifter forecast: a set of drifters released together
    and followed for about three days. Filled by `manage.py archive_drifters`."""

    tracks_filename = models.CharField(max_length=50)
    start = models.DateTimeField("When the drifters are released")
    times = ArrayField(
        models.DateTimeField(),
        help_text="The time of each point of every track, in order")
    upstream_version = models.CharField(max_length=200, blank=True, default="")
    archived_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-start"]
        constraints = [
            models.UniqueConstraint(
                fields=["tracks_filename", "start"], name="one_forecast_per_start"),
        ]

    def __str__(self) -> str:
        return f"{self.tracks_filename} from {self.start:%Y-%m-%d %H:%M} UTC"


class DrifterTrack(models.Model):
    """One drifter's way through one forecast. Point n of `path` is where it
    is at `forecast.times[n]`."""

    forecast = models.ForeignKey(
        DriftForecast, on_delete=models.CASCADE, related_name="tracks")
    drifter_id = models.PositiveIntegerField("Position in LiveOcean's file")
    path = models.LineStringField(srid=4326)
    # path's first point; as geography, so distances to it are in metres
    release = models.PointField(srid=4326, geography=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["forecast", "drifter_id"], name="one_track_per_drifter"),
        ]


class AskUsage(models.Model):
    """How many questions the assistant has answered on a day (UTC), for its
    daily limit, and what Claude cost, for its budget."""

    day = models.DateField(primary_key=True)
    questions = models.PositiveIntegerField(default=0)
    claude_dollars = models.DecimalField(max_digits=10, decimal_places=6, default=0, db_default=0)


class ModelNote(models.Model):
    """How LiveOcean, or this website, works out one part of what the pages
    show, as read from the code. Written by `manage.py explain_model`."""

    # One of world.model_topics.TOPICS
    topic = models.CharField(max_length=40, primary_key=True)
    summary = models.TextField()
    text = models.TextField("In plain words, from the map back to the code")
    details = models.TextField("Formulas and values", blank=True)
    # [{"what", "does", "how", "comes_from"}]
    ingredients = models.JSONField("What goes into it", default=list, blank=True)
    versions = models.TextField(
        "Forecast and record", blank=True,
        help_text="How the forecast's model differs in this from that of the 2013-2024 record")
    limits = models.TextField("What it leaves out", blank=True)
    # [{"what", "boxes": [{"south", "north", "west", "east"}], "forecast", "record"}], the
    # last two each {"inside", "elsewhere"}
    places = models.JSONField(
        default=list, blank=True, help_text="What is worked out differently from place to place")
    # [{"says", "path", "quote", "url"}], each quote found in the file
    sources = models.JSONField(default=list)
    # What it was made from, to tell when that has changed
    fingerprint = models.JSONField(default=dict)
    written_by = models.CharField(max_length=100, blank=True)
    written_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["topic"]

    def __str__(self) -> str:
        return self.topic
