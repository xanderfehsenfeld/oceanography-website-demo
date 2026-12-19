# Ocean data pipeline

Extracts web-sized subsets of LiveOcean model output (run `cas7_t0_x4b`, the
files listed on the site's [Data Access](../../contents/docs/aboutthemodel/data_access/index.mdx)
page) for the interactive visualizations under `app/interactive/ocean/`.

Nothing is downloaded whole. The source files are NetCDF4 (HDF5) on
`s3.kopah.uw.edu`, which supports HTTP range requests, so the scripts read only
the pieces they need (a surface layer, one day, one variable).

## Running

Needs [uv](https://docs.astral.sh/uv/); it installs Python and the packages.
Run from `backend/` (the pipeline's packages are the `pipeline` dependency
group of the backend project):

```bash
cd backend

# Monthly SST anomalies 2014-2024 (~1 min, writes ~8 MB)
uv run --group pipeline python -m oceanpipe.sst_anomaly

# Daily surface fields 2013-2024
uv run --group pipeline python -m oceanpipe.surface index    # ~30 s, ~180 KB
uv run --group pipeline python -m oceanpipe.surface series   # ~15 min, ~24 GB streamed, writes ~49 MB

# Monthly bottom oxygen 2014-2024 and low-oxygen areas (~1 min, writes ~16 MB)
uv run --group pipeline python -m oceanpipe.hypoxia
```

`pnpm run ocean:data` at the repository root runs all four.

`series` and `hypoxia` cache their progress in `backend/.cache/oceanpipe/`
(git-ignored) and pick up where they left off if interrupted. Use
`--vars temp --days 30 --allow-partial` for a quick test run.

Output goes to `public/data/ocean/` at the repository root (set
`OCEAN_DATA_OUT` to write elsewhere). The site reads it from `/data/ocean`; to
serve it from somewhere else, such as a bucket, set
`NEXT_PUBLIC_OCEAN_DATA_BASE`.

## When to run it

The source is a hindcast: fixed files covering 2013–2024 that don't change.
So the pipeline is not a scheduled job and is not part of the site's build
(`series` alone streams ~24 GB over ~15 minutes). Run it:

- once, to produce the data;
- again when the pipeline's output changes: new steps, regions, encodings or
  variables, or source files extended with more years. (The Hypoxia Tracker
  page has no data on the deployed site until the job has run with the
  `hypoxia` step.)

### In the cloud: the `ocean-pipeline` job

The deployed site's data is produced by a Cloud Run job in the
`oceanography-gis` project, next to the data service:

| | |
|---|---|
| Job | `ocean-pipeline` (region `us-west1`), running `python -m oceanpipe` (all four steps) |
| Image | the data service's image; every deploy points the job at the new image (`backend/cloudmigrate.yaml`) |
| Output | bucket `oceanography-gis-ocean-data`, mounted in the job at `/mnt/ocean-data` (`OCEAN_DATA_OUT=/mnt/ocean-data/ocean`) |
| Served from | `https://storage.googleapis.com/oceanography-gis-ocean-data/ocean` (public read) |

Deploying does not run it. Start it when the output needs to change:

```bash
gcloud run jobs execute ocean-pipeline --region us-west1 --project oceanography-gis

# progress and logs
gcloud run jobs executions list --job ocean-pipeline --region us-west1 --project oceanography-gis
gcloud beta run jobs executions logs read <EXECUTION> --region us-west1 --project oceanography-gis
```

A run takes about 20 minutes. Its work files are in the job's memory, so an
interrupted run starts again from the beginning.

The job was created with:

```bash
gcloud run jobs create ocean-pipeline --project oceanography-gis --region us-west1 \
  --image us-west1-docker.pkg.dev/oceanography-gis/cloud-run-source-deploy/liveocean-data-service:latest \
  --command uv --args run,--group,pipeline,python,-m,oceanpipe \
  --cpu 4 --memory 8Gi --task-timeout 3600 --max-retries 0 \
  --add-volume name=ocean-data,type=cloud-storage,bucket=oceanography-gis-ocean-data \
  --add-volume-mount volume=ocean-data,mount-path=/mnt/ocean-data \
  --set-env-vars OCEAN_DATA_OUT=/mnt/ocean-data/ocean,OCEAN_PIPELINE_CACHE=/tmp/oceanpipe
```

### On your machine

Running the pipeline locally (the commands under "Running") writes to
`public/data/ocean/`, which is git-ignored. Point the site at it with
`NEXT_PUBLIC_OCEAN_DATA_BASE=/data/ocean` to try pipeline changes before
running the job.

## Known limitations

- **Regions are hand-drawn boxes** (and one hand-drawn outline, Hood Canal)
  (`regions.py`), written without a
  reference. They should be replaced with a defensible source, such as
  published basin polygons or masks built from the model's bathymetry. See
  the note at the top of `regions.py`.

## Tests

```bash
uv run --group pipeline python -m unittest discover -s oceanpipe/tests
```

These cover the encodings the site's readers mirror, and need no network.

## What it produces

| Path | Contents |
| --- | --- |
| `grid.json` | The model grid cropped to the area the site's map can show (1100 × 564 cells), plus preset regions |
| `sst-anomaly/` | 132 monthly anomaly maps, 12 monthly normals, and area averages, for the Marine Heatwaves page |
| `surface/manifest.json`, `surface/index/` | Where each day of each variable sits in the source files. The Daily Surface Explorer fetches single days (~1.1 MB each) straight from the source with range requests, through the `/api/cas7/` proxy in `next.config.mjs` |
| `surface/series/` | Daily time series of 8 × 8-cell block averages, in tiles, for clicking points on the map |
| `surface/regions/` | Daily averages over the preset regions |
| `hypoxia/` | 132 monthly maps of bottom oxygen in mg/L (one file per year), bottom depth, and `areas.json`: the area below 2, 3 and 5 mg/L in each of the Hypoxia Tracker's regions, each month |

## Format

- **Grid.** The LiveOcean grid is "plaid": each row has one latitude and each
  column one longitude, though the spacing varies. Frames are stored row-major,
  south to north and west to east.
- **Values** are quantized to one byte: 0–254 map linearly (or on a
  `log1p` scale, for phytoplankton) onto the `[min, max]` given in the
  manifest; 255 means no data (land). Values outside the range are clipped.
  JSON would be 5–10 times larger and slower to parse for gridded data;
  quantized binary plus a JSON manifest is the usual approach (it's what
  formats like Zarr do).
- **Bottom oxygen** uses the same bytes with one refinement: each byte is a
  0.05 mg/L bin whose edges include the 2, 3 and 5 mg/L thresholds, so a
  cell is on the same side of a threshold in the file as in the model
  (`quantize` in `hypoxia.py`). The areas in `areas.json` use the grid's true
  cell areas (`1 / (pm * pn)`), and the step ends by recomputing every area
  from the files it wrote and checking they agree.
- **Compression.** `*.bin.gz` files are gzipped by the pipeline. The site
  unzips them itself, so it works whether or not the host adds
  `Content-Encoding`.
- **Time series** in `surface/series/` are delta-encoded per block (first
  byte, then day-to-day changes mod 256), which compresses ~20% better.

The browser-side readers are in `lib/ocean/` at the repository root and have
unit tests in `lib/ocean/__tests__/`, including one that decodes the generated SST data and
checks it against the pipeline's own area averages. `oceanpipe.surface index`
also checks that its hand-written chunk decoder (the same steps the browser
uses) reproduces h5py's reading byte for byte.
