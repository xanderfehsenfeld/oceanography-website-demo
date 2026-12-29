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

## The drifter archive

LiveOcean publishes only its latest drifter forecast, so
`manage.py archive_drifters` keeps each one: a `DriftForecast` with a
`DrifterTrack` (a PostGIS line, one point an hour) per drifter, for Puget Sound
and for Willapa Bay and Grays Harbor. That is about 2,400 tracks and 4 MB a
day. It skips a forecast it already has.

In the cloud the `process-upstream-data` job runs it every half hour of the
morning and early afternoon, Pacific time.
[`schedule-archive.sh`](schedule-archive.sh) sets that up: run it once, after
deploying, and again when it changes. `archive_drifters --from-cache` archives the past forecasts that
`LiveOceanDrifterForecast` still holds.

## The assistant

`/api/ask` answers questions about the data, for the website's page
`/interactive/ask`. Anthropic's Claude, or Google's Gemini, picks from the
read-only tools in `world/ask/tools.py`, we run them, and it words the answer;
it never sees the database. To let it answer something new, add a tool there.

It is off until there is a key of either. Claude is asked first, and Gemini for
simple questions (`is_simple` in `ask/gemini.py`), which it answers faster, or when
Claude has no credits left, has reached a limit, or does not work. Settings, in
`.env` locally and in the `django_settings` secret in production:

| Setting | Default | |
|---|---|---|
| `CLAUDE_API_KEY` | none | from the [Claude Console](https://platform.claude.com/keys/api-keys) |
| `CLAUDE_MODEL` | `claude-opus-5-6` | or `claude-sonnet-5-6`, `claude-haiku-5-5` |
| `GEMINI_API_KEY` | none | from [AI Studio](https://aistudio.google.com/apikey) |
| `GEMINI_MODELS` | `gemini-3.1-flash-lite,gemini-3.5-flash-lite,gemini-3.8-flash` | the next is asked when one is busy or out of free requests |
| `ASK_DAILY_LIMIT` | 100 | questions a day over all visitors; each takes about 2 to 4 requests to the model |

We do not count what Claude costs. What holds it to its credits is set in the
Claude Console: give the key a workspace of its own with a monthly spend limit,
and leave auto-reload off. Once either is used up, Claude answers each request
with an error (400, 402 or 429), and Gemini gets the question.

The page sends the water picked on its map as `context` (up to 3000
characters). It goes only into that reader's own question. All analysis is
here; the page only draws and asks:

- `ask/fields.py` averages the pipeline's files in the bucket (the forecast and
  the 2013-2024 hindcast) over any named water. The first question about a
  dataset downloads it (up to about 30 MB) and keeps only the averages.
- `ask/plumes.py` finds river plumes in the forecast's surface salinity, for the
  assistant and, at `/api/ask/plumes`, for the map: water at least 2 psu fresher
  than its surroundings, joined to a river's mouth (`ask/rivers.py`, placed by
  hand) and put down to the nearest river by water. An estimate: the model has
  no tracer for each river.
- `ask/digest.py` reads `forecast/<date>/digest.json`, which the forecast job
  writes (`oceanpipe/digest.py`): averages, sea level and what is unusual for
  each water, and for the waters around each island and town by the sea
  (`world/data/lands.json`, written by `pnpm run lands:build`). It has to be
  there: without it the tools that need it say so. After a change to the waters
  or the lands, run the forecast job again with `--force`.
- `ask/buoys.py` reads what buoys measure now (NOAA's NDBC, and the UW and
  NANOOS moorings), for a question about the present in water that has a
  buoy, to compare with the forecast at the same place, depth and hour. The
  buoys are listed there by hand. A feed that is down or old leaves its buoy
  out of the answer. The page is sent where they are (the `buoys` event), to
  show one when its name in the answer is pointed at.
- `ask/lines.py` has the lines that cross-sections are cut along: short and
  straight from shore to shore, worked out for any water, or placed by hand
  so that the model does not make up coordinates. The `cross_section` tool reads
  the forecast down through the water along one. It needs a forecast with
  `sections` in its manifest: without them the tool says so.
- `ask/samples.py` has the bottle and CTD casts of 2013-2023, in
  `world/data/samples.json.gz`, written by `pnpm run samples:build`.
- `ask/cited.py` gives an id to each thing that the tools find and the map can
  show, `"bottom [v5]": [30.87, 30.84]`. The model marks a phrase with that id,
  `[phrase](show: v5)`, so the variable, depth and water shown are those of the
  value itself. If the number in the phrase is not one of the id's, but of one
  other, that one is shown. For what has no id, or when the model uses none, there
  are the marks in words below.
- `ask/scenes.py` is what the map shows for a phrase. The model marks phrases as
  `[phrase](show: layer@level; Water; from to until)`; a mark that makes sense
  becomes `[phrase](#1)` and a scene, any other becomes plain words.
- `ask/unmarked.py` marks what the model forgot to. It also links the places
  where drifters end up, "Admiralty Inlet (25)", to just those drifters: at the
  hour when as many are there, or else the one that the sentence tells of.

With `Accept: application/x-ndjson` the answer is streamed, one JSON object a
line: `{"tool"}`, `{"scene"}`, `{"text"}` (a piece to add), `{"reset": true}`
(drop the text so far), then `{"done": true}` or `{"error"}`. Otherwise it is
`{answer, tools}` in one piece.

- `ask/how.py` says how something is worked out, from the notes below.
- The waters are in `world/data/ocean-waters.bin`, the map's own outlines, and
  `water-cells.bin.gz`, the same for each cell of the model's grid. Both are
  written by `pnpm run waters:build`, which has to be run again if the grid
  changes.

If Gemini answers 403 (see the log), the "Generative Language API" is not
enabled in the key's project, or the key's API restrictions leave it out.

A key is free only in a Google Cloud project **without** billing, so not in
`oceanography-gis`. Google's [terms](https://aistudio.google.com/docs/terms)
for free use: it may use and read what is typed, and an app offered to people
in the EEA, Switzerland or the UK must use a paid key. So use a free key for
trying it out, and a paid one, with a budget, on the public site.

### How the model works things out

For questions such as "what goes into the oxygen on the map?" or "how does the
model handle Budd Inlet?" the assistant looks up a `ModelNote`. There is one for
each topic in `world/model_topics.py`: each kind of data, places, rivers, the
weather, and what this website works out itself (plumes, blooms, how usual
something is). Between them they cover every layer of the map and every tool; a
test fails when a new one has no topic.

`manage.py explain_model` writes them, on your own computer, with Claude Code
(`claude`) and GitHub's CLI (`gh`), both signed in:

```shell
uv run python manage.py explain_model --check   # what is missing or out of date
uv run python manage.py explain_model           # write that, and only that
uv run python manage.py explain_model oxygen    # one topic (--force: also if unchanged)
```

It clones [LO](https://github.com/parkermac/LO), LO_roms_user,
LO_roms_source_alt and this repository to `~/.cache/liveocean-model-code`, finds
in LiveOcean's crontabs which version runs daily, and has Claude read the code
for each topic with nothing but reading tools. A second Claude then compares
each claim with the code and corrects it, every quoted line has to be in the
file, and at the end all notes are read together: where two disagree, the code
settles it. All that does not make a note certainly right: read what changed
before it goes to production.

A note is out of date when a file it quotes, the daily runs or its question
changes. A place's own rules are kept as boxes of latitude and longitude, as in
the code; which hold in a water, how large the model's cells are there and which
rivers are near is worked out when it is asked, for any water.

The notes are kept only in the database, not in this repository. To move them to
another one, such as production's (through `cloud-sql-proxy`), export them from
the first and load them with `DATABASE_URL` set to the second:

```shell
uv run python manage.py dumpdata world.ModelNote --indent 1 -o /tmp/model_notes.json
uv run python manage.py loaddata /tmp/model_notes.json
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

## Helpful resources

- https://www.baeldung.com/java-geospatial-applications#2-geospatial-standards-ogc-geoapi
- https://www.mongodb.com/docs/manual/geospatial-queries/
- https://faculty.washington.edu/pmacc/LO/tracks2_PS.html
- https://medium.com/@emmanuelirekponor86/bridging-the-gap-combining-geography-with-web-development-full-stack-a-powerful-combination-for-01af6f2e7632
- [OSGeo GeoTools Java Library](https://www.osgeo.org/projects/geotools/)
- [PostGIS](https://postgis.net/)
- [Article able webGIS](https://www.lifeingis.com/most-popular-framework-for-back-end-webgis-development/)
- [Top Web Frameworks for WebGIS Development: Organized by Context](https://tierrainsights.buzz/top-web-frameworks-for-webgis-development-organized-by-context-a4547e8fafc4)
