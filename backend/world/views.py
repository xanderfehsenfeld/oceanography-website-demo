from datetime import datetime

from django.http import JsonResponse, HttpResponse, Http404
from django.core.serializers import serialize
from django.shortcuts import get_object_or_404
from django.utils.cache import patch_cache_control
from .models import DrifterSnapshot, Feature, FeatureCollection, FeatureProperties, GeometryPoint, LiveOceanDrifterForecast, Track
import requests
from django.contrib.gis.db import models


# How long browsers and caches may reuse a drifter forecast response
FORECAST_MAX_AGE_SECONDS = 300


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


def forecast_drifters(request, tracks_filename, times_filename):

    current_date = datetime.now().date()

    result = LiveOceanDrifterForecast.objects.filter(
        date_of_query=current_date,

        tracks_filename=tracks_filename).first()

    if (result is None):
        # make http get request to get drifter data

        base_url = "https://s3.kopah.uw.edu/liveocean-web/{}"
        drifters_forecast = requests.get(
            base_url.format(tracks_filename),).json()
        times = requests.get(base_url.format(times_filename)).json()
        result = LiveOceanDrifterForecast(
            drifters_forecast=drifters_forecast,
            date_of_query=current_date,
            times=times,
            name="{}, {} for {}".format(
                tracks_filename, times_filename, current_date),
            tracks_filename=tracks_filename,
        )

        result.save()

    response = JsonResponse(result.toJSON(), safe=False)
    # The forecast changes once a day, so a few minutes' caching is safe and
    # spares repeat visits the download
    patch_cache_control(response, public=True, max_age=FORECAST_MAX_AGE_SECONDS)
    return response
