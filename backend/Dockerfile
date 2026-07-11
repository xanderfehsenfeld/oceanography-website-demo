FROM python:3.12-slim-trixie

COPY --from=ghcr.io/astral-sh/uv:latest /uv /uvx /bin/


# Setup GDALd
RUN apt-get update && \
apt-get install -y binutils libproj-dev gdal-bin python3-gdal curl && \
rm -rf /var/lib/apt/lists/*

# Copy the project into the image
COPY . /app

# Disable development dependencies
ENV UV_NO_DEV=1



# Sync the project into a new environment, asserting the lockfile is up to date
WORKDIR /app
RUN uv sync --locked


CMD [ "sh", "./entrypoint.sh"]
