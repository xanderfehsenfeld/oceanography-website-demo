"""Reading drifter forecasts from LiveOcean's public web bucket."""

import requests

UPSTREAM_URL = "https://s3.kopah.uw.edu/liveocean-web/{}"
UPSTREAM_TIMEOUT_SECONDS = 10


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


def download_json(filename):
    response = requests.get(UPSTREAM_URL.format(filename),
                            timeout=UPSTREAM_TIMEOUT_SECONDS)
    response.raise_for_status()
    return response.json()
