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

# Water-column sections along three lines, monthly 2014-2024 (~7 min, ~23 GB streamed, writes ~11 MB)
uv run --group pipeline python -m oceanpipe.sections

# Monthly mean surface currents 2014-2024 (~1.5 min, ~5 GB streamed, writes ~29 MB)
uv run --group pipeline python -m oceanpipe.currents
```

`pnpm run ocean:data` at the repository root runs all six.

`series`, `hypoxia`, `sections` and `currents` cache their progress in `backend/.cache/oceanpipe/`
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
  variables, or source files extended with more years. (The Hypoxia Tracker,
  Cross-sections and Surface Currents pages have no data on the deployed
  site until the job has run with the `hypoxia`, `sections` and `currents`
  steps.)

### In the cloud: the `ocean-pipeline` job

The deployed site's data is produced by a Cloud Run job in the
`oceanography-gis` project, next to the data service:

| | |
|---|---|
| Job | `ocean-pipeline` (region `us-west1`), running `python -m oceanpipe` (all six steps) |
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

A run takes about 30 minutes (the task timeout is an hour). Its work files are in the job's memory, so an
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

- **The section lines are fixed** (`sections.json`). Two follow the deepest
  water of the model's sea floor: they were traced once with a least-cost
  path over the model bathymetry between a few hand-picked points, then
  thinned to waypoints. They are not a published thalweg. The shelf line is
  at 46.5°N, north of the Columbia's mouth, to stay clear of Astoria Canyon.
- **Section velocity is the flow at the line**, not a transport: the monthly
  mean of the model's velocity at each station, projected on the line's
  direction. It shows which way each layer moves, not how much water.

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

| `currents/` | Monthly mean surface currents, eastward and northward, at every grid cell: 132 months (one file per year) and the 12 climatological months, for the Surface Currents page |
| `sections/` | Temperature, salinity, oxygen (mg/L) and along-line velocity in all 30 layers at stations ~1 km apart along three lines (Juan de Fuca to South Sound, Hood Canal, the shelf at 46.5°N): 132 months and 12 climatological months per file, with each station's layer depths and sea-floor depth, for the Cross-sections page |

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
- **Sections** are stored per line and variable as `frames × stations × 30
  layers` (132 months, then the 12 climatological months; layer 0 is at the
  sea floor). Values are two bytes, not one: 0–65534 map linearly onto the
  `[min, max]` in the manifest, little-endian, byte-shuffled (all low bytes,
  then all high bytes) before gzip. The page subtracts a climatological
  month from a month, and one-byte steps would show in the difference.
  The model's layers follow the sea floor, so `depths.bin.gz` gives the
  depth of each layer's centre at each station (float32, below the mean sea
  surface), computed from `h`, `s_rho`, `Cs_r`, `hc` and the mean `zeta`
  with the transform the files name (`Vtransform` 2). Velocity is the
  model's `u` and `v` averaged from the cell's faces to its centre and
  projected on the line's direction (the grid is unrotated, so `u` is east
  and `v` north; the step checks this), positive toward the line's end.
  Each 3-D variable sits in 8 compressed chunks (2 vertical × 2 × 2
  horizontal) and the lines touch all four horizontal quarters, so the step
  reads every chunk of five variables: 175 MB of each ~800 MB file. It ends
  by comparing what it wrote with values read point by point from a source
  file.
- **Surface currents** are the top layer (`s_rho` index 29) of the model's
  `u` and `v`, averaged from the cell's faces to its centre like the section
  velocity. A frame is the eastward byte of every cell, then the northward
  byte of every cell. The bytes are on a square-root scale
  (`currents.py`): 127 is zero, and a component of size `v` m/s is
  `127 ± 127 * sqrt(|v| / 3)`. Monthly means are mostly a few cm/s but
  reach 2.7 m/s in the Columbia River, and a linear byte over that range
  would step by 2.4 cm/s; on this scale the step is 0.4 cm/s at 2 cm/s and
  2 cm/s at 50. The surface sits in 4 of the 8 chunks of each variable, so
  the step reads 40 MB of each ~800 MB file. It ends by comparing what it
  wrote with single faces read one at a time from two source files.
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
