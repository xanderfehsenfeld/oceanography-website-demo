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
    daily limit."""

    day = models.DateField(primary_key=True)
    questions = models.PositiveIntegerField(default=0)
