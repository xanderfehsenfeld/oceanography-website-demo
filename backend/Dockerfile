FROM python:3.14-slim-trixie

COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /bin/


# The libraries that GeoDjango uses. Not gdal-bin and python3-gdal: they bring
# programs, a second Python and headers, which nothing here needs.
RUN apt-get update && \
apt-get install -y --no-install-recommends libgdal36 libgeos-c1t64 && \
rm -rf /var/lib/apt/lists/*

# Copy the project into the image
COPY . /app

# Disable development dependencies
ENV UV_NO_DEV=1
# Use the image's Python 3.14. Without this, uv downloads the newest Python
# allowed by requires-python (>=3.14), e.g. 3.15, for which some
# dependencies (psycopg2-binary) have no prebuilt wheels.
ENV UV_PYTHON=python3.14
ENV UV_PYTHON_DOWNLOADS=never
# Compile the dependencies now. Otherwise every new instance does it when it
# starts, and on Cloud Run the files it writes take up its memory.
ENV UV_COMPILE_BYTECODE=1



# Sync the project into a new environment, asserting the lockfile is up to date.
# The `pipeline` group is for the ocean-pipeline Cloud Run job, which runs
# oceanpipe/ from this same image.
WORKDIR /app
RUN uv sync --locked --group pipeline


CMD [ "sh", "./entrypoint.sh"]
