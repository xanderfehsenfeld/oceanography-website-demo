from datetime import datetime, timedelta

from django.http import JsonResponse
from django.utils import timezone
from django.utils.cache import patch_cache_control

from .models import LiveOceanDrifterForecast
from .upstream import download_json, upstream_version

# How long browsers and caches may reuse a drifter forecast response
FORECAST_MAX_AGE_SECONDS = 300

# How often to ask upstream whether a newer forecast has been uploaded
UPSTREAM_CHECK_INTERVAL = timedelta(minutes=10)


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
            drifters_forecast = download_json(tracks_filename)
            times = download_json(times_filename)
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
