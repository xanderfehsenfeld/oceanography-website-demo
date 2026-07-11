from datetime import datetime

from django.core.management.base import BaseCommand, CommandError
import requests

from world.models import DrifterSnapshot, Feature, FeatureCollection, FeatureProperties, GeometryPoint, LiveOceanDrifterForecast, Track


base_url = "https://s3.kopah.uw.edu/liveocean-web/{}"


class Command(BaseCommand):
    help = "Closes the specified poll for voting"

    def add_arguments(self, parser):
        parser.add_argument("tracks_filename", type=str)
        parser.add_argument("times_filename", type=str)

    def handle(self, *args, **options):
        current_date = datetime.now().date()

        tracks_filename = options["tracks_filename"]

        times_filename = options["times_filename"]

        # make http get request to get drifter data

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
        save_snapshots(result)


def get_points(tracks: list[Track]) -> list[FeatureCollection]:
    """
    For every time-step index, build a FeatureCollection that contains one
    Point Feature per drifter track.
    """
    if not tracks or not tracks[0].x:
        return []

    result: list[FeatureCollection] = []

    for time_index in range(len(tracks[0].x)):
        features: list[Feature] = []

        for drifter_id, track in enumerate(tracks):
            latitude = track.y[time_index]
            longitude = track.x[time_index]

            features.append(
                Feature(
                    type="Feature",
                    properties=FeatureProperties(
                        latitude=latitude,
                        longitude=longitude,
                        id=str(drifter_id),
                    ),
                    geometry=GeometryPoint(
                        type="Point",
                        coordinates=(longitude, latitude),
                    ),
                )
            )

        result.append(FeatureCollection(
            type="FeatureCollection", features=features))

    return result


def save_snapshots(forecast:  LiveOceanDrifterForecast):
    """
    Convert raw Track data all the way to persisted DrifterSnapshot rows.

    Usage::

        tracks = [Track(x=[...], y=[...]), ...]
        snapshots = save_snapshots(tracks)
    """

    list_of_tracks: list[Track] = []
    for track in forecast.drifters_forecast:
        list_of_tracks.append(Track(x=track["x"], y=track["y"]))

    times = forecast.times

    feature_collections = get_points(list_of_tracks)
    snapshots = [
        DrifterSnapshot.from_feature_collection(
            time_index=i,  fc=fc, time=times[0]["t"][i], forecast=forecast)
        for i, fc in enumerate(feature_collections)
    ]

    return DrifterSnapshot.objects.bulk_create(snapshots,
                                               update_conflicts=True,
                                               update_fields=[
                                                   "drifter_ids",  "locations", "time"],

                                               unique_fields=[
                                                   "time_index", "forecast_id"]
                                               )
