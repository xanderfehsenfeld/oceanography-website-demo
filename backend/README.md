# Liveocean Data Service

Application and database to fetch, transform, store, and serve data from University of Washington's [LiveOcean](https://faculty.washington.edu/pmacc/LO/LiveOcean.html) service.

## Prerequisites

- `uv` [python package manager](https://github.com/astral-sh/uv)
- Either
  - `docker` if you want to run the database locally
  - `cloud-sql-proxy` if you want to proxy to a google cloud sql instance.

## Quick start: run it locally with the website

```shell
cp .env.example .env        # first time only: local-only settings
docker compose up --build   # database + API on http://localhost:8080
```

This starts PostGIS and the Django development server, applies migrations,
and reloads when you edit code. Then, from the repository root, start the
website against it:

```shell
pnpm run dev:local          # BACKEND_URL=http://localhost:8080 pnpm run dev
```

and open
<http://localhost:3000/api/forecast/drifters/PS_tracks.json-PS_times.json>:
the website's dev server proxies that request to this service. See
"Developing the website and backend together" in the
[root README](../README.md).

If port 5432 is already taken on your machine, change `PG_PORT` (and the port
in `DATABASE_URL`) in `.env`.

## Setup/install (without Docker for the service)

1. `cp .env.example .env`. The example values work with the database
   container as they are. To use a Cloud SQL instance instead, set
   `DATABASE_URL` to it:

```shell
DATABASE_URL=postgres://<username>:<password>@//cloudsql/<google cloud sql endpoint>
SECRET_KEY=<A secret key for the django app>
DEBUG=True  # local development only; production leaves it unset (off)
```

2. `docker compose up db` to start only the database, and wait for it to finish starting. OR start the Cloud Sql proxy: `cloud-sql-proxy <google cloud project id>:<region>:<cloud sql instance name>`.
3. `uv sync` to install python packages.
4. `uv run python manage.py migrate` to apply migrations.
5. `uv run python manage.py runserver 8080` to run the development server on
   the port the website's `pnpm run dev:local` expects.

## Run the production image

Run the following command to build and run the docker container. May take awhile on the first time to build.

`docker run -p 8080:8080 --rm -it $(docker build -q .)`

## Ocean data pipeline

[`oceanpipe/`](oceanpipe/README.md) extracts web-sized subsets of LiveOcean
model output for the website's Marine Heatwaves, Daily Ocean Surface
Explorer, Hypoxia Tracker, Cross-sections and Surface Currents pages. It is a set of command-line scripts, not part of the Django
service, though it ships in the same image (its packages are the `pipeline`
dependency group). In the cloud it runs as the `ocean-pipeline` Cloud Run
job, started by hand; see [oceanpipe/README.md](oceanpipe/README.md). To run
it locally:

```shell
uv run --group pipeline python -m oceanpipe.sst_anomaly
uv run --group pipeline python -m oceanpipe.surface index
uv run --group pipeline python -m oceanpipe.surface series
uv run --group pipeline python -m oceanpipe.hypoxia
uv run --group pipeline python -m oceanpipe.sections
uv run --group pipeline python -m oceanpipe.currents
```

# CI/CD

- **CI** (GitHub Actions, `.github/workflows/backend-ci.yml` at the repository
  root): on every pull request and push to `main` that changes `backend/`,
  builds the production image and runs the tests against a throwaway PostGIS database and
  fails if a model change is missing its migration. It also runs the ocean
  pipeline's tests (`oceanpipe/tests`).
- **CD** (Cloud Build, `backend/cloudmigrate.yaml`): every push to `main` that
  changes `backend/` runs the `backend-continuous-delivery` trigger in Google
  Cloud project `oceanography-gis`. It
  builds the Docker image, pushes it to Artifact Registry
  (`us-west1-docker.pkg.dev/oceanography-gis/cloud-run-source-deploy/liveocean-data-service`,
  tagged with the build ID and `latest`), deploys it to the `oceanography-gis`
  Cloud Run service, and points the `process-upstream-data` Cloud Run job at
  the same image, and likewise the `ocean-pipeline` job (which only runs
  when started by hand). Migrations run when the container starts
  (`entrypoint.sh`).

So deploying is: merge a pull request into `main`.

Useful commands:

```shell
# Deploy the current checkout by hand (same pipeline as the trigger),
# from the repository root
gcloud builds submit --config backend/cloudmigrate.yaml --project oceanography-gis

# Recent builds, and the logs of one
gcloud builds list --project oceanography-gis --limit 5
gcloud builds log <BUILD_ID> --project oceanography-gis

# What is live
gcloud run services describe oceanography-gis --region us-west1 --project oceanography-gis

# Roll back to an earlier revision
gcloud run revisions list --service oceanography-gis --region us-west1 --project oceanography-gis
gcloud run services update-traffic oceanography-gis --to-revisions <REVISION>=100 \
    --region us-west1 --project oceanography-gis

# Service logs
gcloud beta run services logs tail oceanography-gis --project oceanography-gis --region us-west1
```

Production settings (`DATABASE_URL`, `SECRET_KEY`) come from the
`django_settings` secret in Secret Manager.

# Implementation details

## Database

Dockerized Postgres + PostGIS

## Service

Django + GeoDjango

## Development and helpful scripts

### Run tests

```shell
#Run tests
uv run --env-file=.env python manage.py test

#Ocean pipeline tests (no database or network needed)
uv run --group pipeline python -m unittest discover -s oceanpipe/tests

#Run and watch tests with entr

find . -name '*.py' | entr -c uv run --env-file=.env python manage.py test
```

### Regenerate fixture data. Usually only necessary after changing database schema

```shell
uv run --env-file=.env python manage.py dumpdata \
    --indent=4 \
    --natural-foreign \
    --natural-primary \
    > world/fixtures/one-forecast.json
```

## Helpful resources

- https://www.baeldung.com/java-geospatial-applications#2-geospatial-standards-ogc-geoapi
- https://www.mongodb.com/docs/manual/geospatial-queries/
- https://faculty.washington.edu/pmacc/LO/tracks2_PS.html
- https://medium.com/@emmanuelirekponor86/bridging-the-gap-combining-geography-with-web-development-full-stack-a-powerful-combination-for-01af6f2e7632
- [OSGeo GeoTools Java Library](https://www.osgeo.org/projects/geotools/)
- [PostGIS](https://postgis.net/)
- [Article able webGIS](https://www.lifeingis.com/most-popular-framework-for-back-end-webgis-development/)
- [Top Web Frameworks for WebGIS Development: Organized by Context](https://tierrainsights.buzz/top-web-frameworks-for-webgis-development-organized-by-context-a4547e8fafc4)
