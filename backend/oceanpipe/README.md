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

# Spring bloom start date per cell and year, 2013-2024 (~3 min, ~5.3 GB streamed, writes ~1 MB)
# needs `surface index` to have run
uv run --group pipeline python -m oceanpipe.bloom

# Daily surface fields at half resolution, a file per variable and month, for playback
# (~35 min, ~24 GB streamed, writes ~0.5 GB; needs `surface index` to have run)
uv run --group pipeline python -m oceanpipe.surface_frames
```

`pnpm run ocean:data` at the repository root runs all eight.

`series`, `hypoxia`, `sections`, `currents` and `bloom` cache their progress in `backend/.cache/oceanpipe/`
(git-ignored) and pick up where they left off if interrupted. Use
`--vars temp --days 30 --allow-partial` for a quick test run.

`surface_frames` needs no cache: it skips every month whose file is already
in the output, so a second run only writes what is missing (`--force`
rewrites). `--vars temp,salt --months 2015-01:2015-12` limits it to some
variables and months, for a test run or to spread the work over several runs.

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
  Cross-sections, Surface Currents and Spring Bloom Timing pages have no
  data on the deployed site until the job has run with the `hypoxia`,
  `sections`, `currents` and `bloom` steps. The Daily Surface Explorer
  works without the `surface_frames` step, but plays by fetching whole days
  (~1.1 MB each) until it has run: see "Playback frames" below.)

### In the cloud: the `ocean-pipeline` job

The deployed site's data is produced by a Cloud Run job in the
`oceanography-gis` project, next to the data service:

| | |
|---|---|
| Job | `ocean-pipeline` (region `us-west1`), running `python -m oceanpipe` (all eight steps) |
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

The first seven steps take about 30 minutes. Their work files are in the
job's memory, so an interrupted run starts them again from the beginning.

`surface_frames` runs last and is expected to take about as long again
(measured on a workstation: 2.2 to 3.7 s per variable and month, 720 of
them; not yet timed in the job). **Both together do not fit the job's
one-hour task timeout.** Either raise it once,

```bash
gcloud run jobs update ocean-pipeline --region us-west1 --project oceanography-gis --task-timeout 7200
```

or run the step on its own, which fits in an hour and is all that is
needed when only the frames are missing (the other steps' output is already
in the bucket):

```bash
gcloud run jobs execute ocean-pipeline --region us-west1 --project oceanography-gis \
  --args run,--group,pipeline,python,-m,oceanpipe.surface_frames
```

A run of this step that is cut short loses nothing: the month files it
wrote are in the bucket and the manifest lists them, so the site plays the
months that exist from the frames and the rest from whole days, and the
next run writes only the missing months.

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

## The daily forecast

`forecast.py` is the one step that is not a hindcast. It copies LiveOcean's
newest three-day forecast for the Ocean Forecast page
(`app/interactive/ocean/forecast/`), so it runs every day. Its sources are
the extractions that LiveOcean's own post-processing publishes each morning
(`driver/driver_post1.py` and `lo_tools/post_argfun.copy_to_kopah` in
[parkermac/LO](https://github.com/parkermac/LO)):

| File in `https://s3.kopah.uw.edu/liveocean-share/f<YYYY.MM.DD>/` | Contents |
| --- | --- |
| `surface.nc` (~280 MB) | salt, temp, zeta (sea level) on the cas7 grid, hourly: 73 times |
| `layers.nc` (~3.1 GB) | temp, salt, phytoplankton, NO3, oxygen, PH, ARAG at the surface, 10 to 2500 m and the bottom, every 4 hours: 19 times |
| `layers2.nc` (~180 MB) | the same, surface to 50 m and the bottom, on the nested Willapa Bay / Grays Harbor grid (`wgh2`, 416 × 266, ~200 m cells) |

Each has a `<name>_done.txt` once its upload is complete; the files appear
between about 14:30 and 17:30 UTC. The bucket can't be listed and sends no
CORS headers, so the browser could not read it even if the files were small.

```bash
# The newest complete forecast (~2 min, ~1.2 GB streamed, writes ~75 MB)
uv run --group pipeline python -m oceanpipe.forecast

# A quick test: two times of two variables, somewhere else
uv run --group pipeline python -m oceanpipe.forecast --steps 2 --vars temp,PH --out /tmp/fc
```

It writes full-resolution frames, one per region, variable, level and time
(1,378 files of 10-200 KB), into `forecast/<YYYY-MM-DD>/`, then that
forecast's `manifest.json`, then `forecast/latest.json`. A forecast with a
manifest is complete and is not written again, so the job can run twice a
day. Forecasts more than 4 days older than the newest are deleted.

In the cloud it is the `ocean-forecast` job, started by Cloud Scheduler at
18:30 and 22:00 UTC. `oceanpipe/schedule-forecast.sh` sets up both (run it
once; it is safe to run again). Start it by hand with

```bash
gcloud run jobs execute ocean-forecast --region us-west1 --project oceanography-gis
```

To try the page with a forecast on your machine, run the step locally and
start the site with `NEXT_PUBLIC_OCEAN_DATA_BASE=/data/ocean`.

## Known limitations

- **No forecast currents.** LiveOcean publishes no hourly velocities (its
  `layers_uv` job is not in the daily list), so the forecast page shows the
  tide as sea level instead. The forecast movies' surface speed comes from
  history files that are not published.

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

- **Bloom start dates depend on the definition**, most of all on the
  shelf and offshore. See "Bloom start" below before reading anything into
  them.

## Bloom start

`bloom.py` dates the start of the spring bloom in each cell and year from
the daily surface `phytoplankton` (the model's phytoplankton nitrogen,
`millimole_nitrogen meter-3`, top layer, tidally averaged; the units are
read from the file). The definition is one set of constants, `DEFINITION`
at the top of `bloom.py`:

> The start is the first day between 1 January and 31 July on which the
> 7-day running mean rises above the cell's own median for that calendar
> year plus 5%, and then stays above it for 14 days in a row.

This is the threshold method of Siegel et al. (2002, *Science* 296,
730-733), who dated bloom initiation as the first rise of chlorophyll 5%
above its annual median; it is the most used definition in the phenology
literature (Henson et al. 2009; Cole et al. 2012; Racault et al. 2012;
Brody et al. 2013 compare it with the others). It needs no fitted curve and
no absolute concentration, so it does not depend on the model's biomass
being right, only on its timing. The smoothing, the persistence and the
search window are the usual additions for daily data; satellite studies
get the same effect from 8-day composites. A cell with no such rise is
stored as "no start" (byte 254), never as a day.

The site's owner listed the definition as an open question, so it was
checked on the model's output rather than assumed (all 259 000 water cells,
all 12 years unless noted):

- **It gives plausible dates.** Regional medians: Puget Sound 19 March to
  17 April (mean 4 April), Hood Canal 17 March to 22 April, Strait of
  Georgia 27 February to 14 April, Strait of Juan de Fuca 17 March to 15
  April, shelf 9 March to 17 April, open ocean 17 February to 22 March.
  Year-to-year standard deviation of a regional median is 8 to 14 days.
- **Few cells have no start**: 0.2% (0.3% in 2022), nearly all of them
  the Columbia and Fraser river channels, where the model has almost no
  phytoplankton, and some very shallow cells (1 to 4% of cells shallower
  than 10 m).
- **It is not dominated by noise.** Fewer than 1% of cells differ by more
  than two weeks from the median of their eight neighbours (1 to 2.5% in
  Puget Sound and the Strait of Georgia, about 2% in the Columbia plume in
  2019).
- **Persistence matters most.** With 3 or 7 days instead of 14, short
  late-winter events are taken as the start: in 2015 and 2022, 7 to 16% of
  cells would "start" in January, and the shelf's median for 2015 moves
  from 2 April to 20 February. With 21 days little changes (9 to 18% of
  cells move by more than two weeks, mostly on the shelf). Inside the
  Salish Sea 7 or more days gives the same regional medians within a few
  days in two of the three years checked, and up to two weeks earlier in
  2022.
- **The threshold matters less, within limits.** 0%, 5% and 10% above the
  median agree within a few days inside the Salish Sea; at 20% the dates
  jump by weeks in some years, and at 50% a fifth of cells have no start.
- **Where it is fragile: the shelf and the open ocean.** The model's
  surface phytoplankton there rises in two steps, a modest one in late
  winter and a larger one when upwelling starts in May or June. The
  year's median lies between them, so in a given year either one can be
  the first persistent rise: the shelf's median moves by up to six weeks
  with the persistence or the threshold (2019: 17 March at 5%, 28 April
  at 10%). Offshore the surface is poor in summer, which lowers the
  median, and the start falls in late February or March.
- **What it dates.** In the Salish Sea the model's phytoplankton climbs
  steeply from mid-February and then levels off for the summer. The
  year's median is close to that level, so the date marks the water
  reaching the growing season's typical concentration, two to four weeks
  after the first visible rise. This is how the method behaves, not an
  error (Brody et al. 2013 make the same point), but it should not be
  read as "the first day anything grew".

Alternatives tried on the same data, and why they were not used:

| Method | Result |
| --- | --- |
| Threshold at a fraction of each year's range (winter minimum + 15%, 25% or 50% of the rise) | Dates the first rise (Puget Sound early to mid March at 15-25%), but more cells without a start, and the shelf swings between February and May from year to year (standard deviation 24 days at 25%) |
| Day the cumulative sum reaches 15% of the year's total (Brody et al. 2013) | Very stable (standard deviation 5 to 7 days) because it integrates over months; late (Puget Sound 22 April) and barely moves between years, so it would hide the variation the page is about |
| Day of the fastest increase (Sharples et al. 2006) | Picks summer events as often as the spring rise (Puget Sound anywhere from 11 April to 10 July); unusable on daily model output |
| Median + 5% on unsmoothed values, no persistence (Siegel's original, made for 8-day data) | A quarter of cells start in January |

The step also runs the detection on the 8 × 8-cell block averages that
`surface/series/` holds (`blocks/`), so the page's click-a-point chart can
mark a start and a threshold computed by the same function as the map's,
on the series it actually draws. `regions.json` has, per region and year,
the median and quartiles of the cells' start days (cells without a start
are counted, not averaged in) and an ordinary least-squares trend of the
medians with the 95% confidence interval of its slope. Twelve points give
wide intervals: no region's trend is distinguishable from zero. The step
ends by recomputing these statistics from the frames it wrote.

`--keep-daily` caches each year's daily values (390 MB a year) so a changed
definition can be re-run in seconds without downloading; the scratch
analysis behind the numbers above was done that way. Without it the cache
holds only each year's result, keyed by the definition.

## Tests

```bash
uv run --group pipeline python -m unittest discover -s oceanpipe/tests
```

These cover the encodings the site's readers mirror, the bloom-start
detection (made-up series: a clear bloom, none, a noisy one, an early spike
that does not last, a bloom outside the search window) the playback
frames (the calendar, the half-resolution means, the month file's layout,
the manifest listing the files that exist) and the forecast (which
forecast to take, which file each frame comes from, masking and the files
the site reads), and need no network.

## What it produces

| Path | Contents |
| --- | --- |
| `grid.json` | The model grid cropped to the area the site's map can show (1100 × 564 cells), plus preset regions |
| `sst-anomaly/` | 132 monthly anomaly maps, 12 monthly normals, and area averages, for the Marine Heatwaves page |
| `surface/manifest.json`, `surface/index/` | Where each day of each variable sits in the source files. The Daily Surface Explorer fetches single days (~1.1 MB each) straight from the source with range requests, through the `/api/cas7/` proxy in `next.config.mjs` |
| `surface/series/` | Daily time series of 8 × 8-cell block averages, in tiles, for clicking points on the map |
| `surface/regions/` | Daily averages over the preset regions |
| `surface/frames/` | Every day of every surface variable at half resolution (550 × 282 cells), one file per variable and calendar month (720 files of 0.5–1.2 MB, ~0.5 GB in all), and `manifest.json`. The Daily Surface Explorer plays from these; paused, it shows the full-resolution day |
| `hypoxia/` | 132 monthly maps of bottom oxygen in mg/L (one file per year), bottom depth, and `areas.json`: the area below 2, 3 and 5 mg/L in each of the Hypoxia Tracker's regions, each month |
| `bloom/` | Day of the year the spring bloom starts in each cell, one map per year 2013-2024 (`start/`), each cell's median over the years, the same detection on 8 × 8-cell block averages with its thresholds (`blocks/`), and `regions.json`: median, quartiles and trend per region, for the Spring Bloom Timing page |
| `currents/` | Monthly mean surface currents, eastward and northward, at every grid cell: 132 months (one file per year) and the 12 climatological months, for the Surface Currents page |
| `forecast/` | The newest three-day forecasts (see "The daily forecast"): `latest.json`, and per forecast `manifest.json`, each region's `grid.json` and full-resolution frames of 8 variables at up to 5 levels, hourly or every 4 hours, with area averages and sea level at two tide gauges in the manifest, for the Ocean Forecast page |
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
- **Bloom start** frames hold the day of the year as the byte itself
  (1 = 1 January; the encoding in the manifest is the identity), 254 for
  water where no start was found and 255 for land. `blocks/threshold.bin.gz`
  is little-endian float32 in the model's units, years × blocks.
- **Compression.** `*.bin.gz` files are gzipped by the pipeline. The site
  unzips them itself, so it works whether or not the host adds
  `Content-Encoding`.
- **Time series** in `surface/series/` are delta-encoded per block (first
  byte, then day-to-day changes mod 256), which compresses ~20% better.
- **Playback frames** (`surface/frames/<variable>/<YYYY-MM>.bin.gz`) hold a
  calendar month of days, day-major: the first day's frame, then each
  day's frame as its change from the day before, byte by byte, mod 256
  (10–15% smaller after gzip than the plain bytes). A frame is 550 × 282
  bytes, row-major like every other frame: coarse cell (R, C) is the mean
  of the water cells among full-grid cells (2R..2R+1, 2C..2C+1), and 255
  if all four are land. The bytes use the variable's encoding from
  `surface/manifest.json` (repeated in the frames manifest): one step is
  0.10 °C, 0.13 psu, 2 mmol/m³ of oxygen, 0.19 mmol/m³ of nitrate and 1.4%
  of (1 + phytoplankton), each 1% or less of the explorer's default colour
  range, which is too small to show as bands. `manifest.json` gives the
  coarse and full shapes, the path pattern, every month of the record with
  the index of its first day and its length, and for each variable the
  months that have a file.

The browser-side readers are in `lib/ocean/` at the repository root and have
unit tests in `lib/ocean/__tests__/`, including one that decodes the generated SST data and
checks it against the pipeline's own area averages. `oceanpipe.surface index`
also checks that its hand-written chunk decoder (the same steps the browser
uses) reproduces h5py's reading byte for byte.

## Playback frames

The Daily Surface Explorer shows one day at full resolution by reading it
straight from the model's file: ~1.1 MB a day. That is too much to play
through: at nine days a second it would need 10 MB/s. `surface_frames.py`
prerenders what playback draws instead, at half resolution: 0.5–1.2 MB for
a whole month, about 0.2 MB/s at the same speed. The site blends between
consecutive days on the GPU, fetches the next month ahead of the playhead,
and swaps in the full-resolution day when playback stops, so the coarser
grid is only on screen while the picture is moving.

Measured for 2015 (`--vars temp,salt --months 2015-01:2015-12`, and August
for the other three), on a workstation with 12 download threads:

| Variable | Month file, gzipped | Time per month |
| --- | --- | --- |
| temp | 0.52–0.85 MB (7.9 MB for the year) | 3.7 s |
| salt | 0.49–0.63 MB (6.7 MB for the year) | 2.2 s |
| oxygen | 0.88 MB (August) | 7 s for one month alone, start-up included |
| phytoplankton | 1.13 MB (August) | 6 s, likewise |
| NO3 | 0.80 MB (August) | 6 s, likewise |

For the whole record (144 months × 5 variables = 720 files) that is about
0.5 GB written and 25 to 45 minutes; nearly all of the time is downloading
and unpacking the model's daily chunks (24 GB), as in `surface series`.

Each month file is written under a temporary name, read back and compared
with what was meant to be written, and only then given its real name: a
file that exists is a whole, checked month, which is what lets the step
skip it next time.
