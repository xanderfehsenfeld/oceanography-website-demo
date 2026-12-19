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
```

`pnpm run ocean:data` at the repository root runs all three.

`series` caches its progress in `backend/.cache/oceanpipe/` (git-ignored) and
picks up where it left off if interrupted. Use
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
- again when the pipeline's output changes: new regions, encodings or
  variables, or source files extended with more years.

Today it is run by hand and the output sits in `public/data/ocean/`, which is
git-ignored, so a deployed site has no data until the output is hosted
somewhere and `NEXT_PUBLIC_OCEAN_DATA_BASE` points at it.

**Planned (not built yet):** run it in the cloud next to the data service, as
a Cloud Run job like `process-upstream-data`, writing to a Cloud Storage
bucket that the site reads. It would be started by hand, or by Cloud Build
when `backend/oceanpipe/` changes, rather than on a timer. That needs an
image with the `pipeline` dependency group, a bucket, and
`OCEAN_DATA_OUT` support for writing to it.

## Known limitations

- **Regions are hand-drawn boxes** (`regions.py`), written without a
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
