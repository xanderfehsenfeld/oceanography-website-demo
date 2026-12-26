"""The archive of drifter forecasts. LiveOcean only publishes the latest one,
so each has to be kept on the day it comes out."""

import math
from datetime import datetime, timedelta, timezone

from django.contrib.gis.geos import LineString, Point
from django.db import transaction

from .models import DrifterTrack, DriftForecast

# As offsets, not as a time zone: at the change to winter time, 1 am comes
# twice, and only the label's PDT or PST says which one is meant
UTC_OFFSET_HOURS = {"PST": -8, "PDT": -7}


def parse_time(label: str) -> datetime:
    """The moment a label such as "06/22/2026 - 05PM PDT" stands for."""
    wall_clock, zone = label.rsplit(" ", 1)
    offset = timezone(timedelta(hours=UTC_OFFSET_HOURS[zone]))
    return (datetime.strptime(wall_clock.strip(), "%m/%d/%Y - %I%p")
            .replace(tzinfo=offset).astimezone(timezone.utc))


def archive_forecast(tracks_filename, tracks, times, upstream_version=""):
    """
    Keep a forecast as LiveOcean publishes it (`tracks`: [{x: [...], y: [...]}],
    `times`: [{t: [...]}]). A forecast already kept for the same start is
    replaced. Raises ValueError, keeping nothing, if the files do not belong
    together or are incomplete.
    """
    moments = [parse_time(label) for label in times[0]["t"]]
    if len(moments) < 2 or not tracks:
        raise ValueError(f"{tracks_filename} is empty")

    rows = []
    for drifter_id, track in enumerate(tracks):
        points = [(float(x), float(y)) for x, y in zip(track["x"], track["y"], strict=True)]
        if len(points) != len(moments):
            raise ValueError(
                f"{tracks_filename}: drifter {drifter_id} has {len(points)} "
                f"points for {len(moments)} times")
        if not all(math.isfinite(v) for point in points for v in point):
            raise ValueError(
                f"{tracks_filename}: drifter {drifter_id} has a missing position")
        rows.append(DrifterTrack(
            drifter_id=drifter_id,
            path=LineString(points, srid=4326),
            release=Point(points[0], srid=4326)))

    with transaction.atomic():
        forecast, _ = DriftForecast.objects.update_or_create(
            tracks_filename=tracks_filename, start=moments[0],
            defaults={"times": moments, "upstream_version": upstream_version})
        forecast.tracks.all().delete()
        for row in rows:
            row.forecast = forecast
        DrifterTrack.objects.bulk_create(rows, batch_size=500)
    return forecast
