from datetime import datetime, timedelta

from django.http import JsonResponse, HttpResponse, Http404
from django.core.serializers import serialize
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.cache import patch_cache_control
from .models import DrifterSnapshot, Feature, FeatureCollection, FeatureProperties, GeometryPoint, LiveOceanDrifterForecast, Track
import requests
from django.contrib.gis.db import models


# How long browsers and caches may reuse a drifter forecast response
FORECAST_MAX_AGE_SECONDS = 300

# How often to ask upstream whether a newer forecast has been uploaded
UPSTREAM_CHECK_INTERVAL = timedelta(minutes=10)

UPSTREAM_URL = "https://s3.kopah.uw.edu/liveocean-web/{}"
UPSTREAM_TIMEOUT_SECONDS = 10


def snapshots(request, tracks_filename, times_filename):
    current_date = datetime.now().date()

    matching_forecast = get_object_or_404(LiveOceanDrifterForecast,
                                          date_of_query=current_date,

                                          tracks_filename=tracks_filename)

    result = DrifterSnapshot.objects.filter(
        forecast_id=matching_forecast)

    result_as_list: list[dict] = []
    for snapshot in result:
        result_as_list.append(snapshot.toJSON())

    return JsonResponse(result_as_list, safe=False)


def upstream_version(tracks_filename, times_filename):
    """
    The upstream files' ETags, which change when a new forecast is uploaded,
    or None if upstream cannot be asked.
    """
    tags = []
    try:
        for filename in (tracks_filename, times_filename):
            response = requests.head(UPSTREAM_URL.format(filename),
                                     timeout=UPSTREAM_TIMEOUT_SECONDS)
            response.raise_for_status()
            tags.append(response.headers.get("ETag")
                        or response.headers.get("Last-Modified", ""))
    except requests.RequestException:
        return None
    return " ".join(tags)


def forecast_drifters(request, tracks_filename, times_filename):

    current_date = datetime.now().date()
    now = timezone.now()

    result = LiveOceanDrifterForecast.objects.filter(
        date_of_query=current_date,

        tracks_filename=tracks_filename).first()

    # A new forecast is uploaded once a day, at a time of its own (about
    # 7:20 am Pacific for Puget Sound), so the date alone cannot say whether
    # the one stored is the latest: every few minutes, ask upstream.
    recently_checked = (result is not None and result.checked_at is not None
                        and now - result.checked_at < UPSTREAM_CHECK_INTERVAL)

    if not recently_checked:
        version = upstream_version(tracks_filename, times_filename)

        if result is not None and version is None:
            # Upstream cannot be reached: keep serving what is stored
            pass
        elif result is not None and version == result.upstream_version:
            result.checked_at = now
            result.save(update_fields=["checked_at"])
        else:
            drifters_forecast = requests.get(
                UPSTREAM_URL.format(tracks_filename),
                timeout=UPSTREAM_TIMEOUT_SECONDS).json()
            times = requests.get(UPSTREAM_URL.format(times_filename),
                                 timeout=UPSTREAM_TIMEOUT_SECONDS).json()
            result = LiveOceanDrifterForecast(
                drifters_forecast=drifters_forecast,
                date_of_query=current_date,
                times=times,
                name="{}, {} for {}".format(
                    tracks_filename, times_filename, current_date),
                tracks_filename=tracks_filename,
                upstream_version=version or "",
                checked_at=now,
            )

            result.save()

    response = JsonResponse(result.toJSON(), safe=False)
    # Upstream is checked at most every few minutes, so a few minutes'
    # caching delays a new forecast little and spares repeat visits the
    # download
    patch_cache_control(response, public=True, max_age=FORECAST_MAX_AGE_SECONDS)
    return response
