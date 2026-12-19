# Visualizations: design

## Depends on PR #102

These pages build on what PR #102 delivers once it is ported to deck.gl. Expected
from it (names as in the PR; adjust to whatever lands):

- `lib/ocean/*`: byte-quantised field format (255 = land, range in a JSON manifest),
  decoders, grid lookup, colour maps, fetchers.
- A GPU field layer for `DeckMap` that takes a one-byte grid and a colour ramp.
- `components/charts/*`: `TimeSeriesChart` with a time cursor, `ColorLegend`,
  `MonthMatrix`.
- Pins and hover readouts on fields.
- `pipeline/oceanpipe/*`: range-request reading of the `cas7_t0_x4b` extractions.

Requests to that work, if not already there:

1. **Two-frame blending.** The field layer accepts two frames and a mix factor
   (`frameA`, `frameB`, `t`) and blends in the fragment shader, so playback
   interpolates between time steps for free (requirement 0.2).
2. **Colour ramp as a uniform/texture**, not baked in, so range and theme changes
   cost nothing (0.3).
3. **A shared clock hook** (below) rather than a per-page copy of `usePlayback`.
4. **Frame stack loader**: fetch one file holding N frames and expose frame `i` as a
   texture without re-decoding.

If any of these are missing when this work starts, build them here as small
additions to those modules rather than parallel versions.

## Shared pieces

### Clock

`lib/time/useClock.ts`: one hook per page.

```ts
const clock = useClock({ start, end, stepMs, loop: true })
// clock.time (ms, continuous), clock.index (float), clock.playing, clock.speed
// clock.seek(t), clock.play(), clock.pause(), clock.setSpeed(n)
```

- Driven by `requestAnimationFrame`. `time` is continuous, so layers get a fractional
  index and blend between steps.
- The value is held in a ref and published through `useSyncExternalStore`, with a
  throttled React update (about 10 Hz) for text readouts. Layers that need every
  frame read the ref and update deck.gl props directly. This avoids re-rendering the
  React tree 60 times a second, which is what `usePlayback`'s `setSliderValue` does
  today (`app/interactive/drifters/usePlayback.ts`).
- `components/map/time-controls.tsx` is driven by this hook. The drifter pages can
  move to it later; not required here.

### URL state

`lib/url-state.ts`: a small typed wrapper over `useSearchParams` +
`history.replaceState` (no navigation, debounced 300 ms). Keys: `v` (variable),
`t` (ISO time), `z` (depth), `p` (pins), `site`, `place`, `c` (camera
`lat,lng,zoom,pitch,bearing`). Evaluate `nuqs` before writing this by hand.

### Page layout

`components/map/map-page.tsx` from the `design-system` spec: map, docked time
controls, linked chart, info panel.

### Data hosting

All derived data goes in the `liveocean-web` bucket, read through the existing
`/api/liveocean-web/:file` rewrite (`next.config.mjs`), with
`NEXT_PUBLIC_OCEAN_DATA_BASE` to override, as PR #102 proposes. Files are
immutable per forecast date so they cache well.

## 1. Forecast explorer

### Data

One file per region × variable × forecast date, plus a manifest.

```
forecast/latest.json
  { "run": "2026-12-19T00:00Z", "times": [...ISO, hourly...],
    "regions": { "ps": { "grid": "forecast/grid-ps.json",
                         "vars": { "temp_top": { "file": "forecast/2026-12-19/ps-temp_top.bin",
                                                  "min": 4.0, "max": 16.0, "unit": "°C" } } } } }

forecast/<date>/<region>-<var>.bin
  N frames × (ny × nx) bytes, quantised to the manifest's min/max, 255 = land,
  delta-encoded along time, then gzip or brotli.
```

Size estimate: a regional grid of about 400 × 300 cells × 73 hourly frames is 8.8 MB
raw. Time-delta plus gzip typically gives 5–10× on smooth fields, so 1–2 MB per
variable. The full domain needs either a coarser grid for the forecast (every second
cell) or tiles; decide after measuring real files (requirement 1.10).

Point forecasts for preset sites: `forecast/<date>/sites.json`, full-precision
series per site and variable, small.

### Who makes the frames (open question 1)

| Option | Notes |
| --- | --- |
| **A. Add an export step to the LiveOcean post-processing** that already makes the movies | Best data (native grid, same run). Needs the model maintainers to run a script we provide. Preferred. |
| B. A scheduled job in `backend/` (Cloud Run) or a GitHub Action that reads the daily forecast NetCDF by HTTP range request, like `pipeline/oceanpipe` does for the hindcast | No change on the UW side, but depends on the forecast files being reachable over HTTP and on their layout staying stable. |
| C. Decode the existing mp4 in the browser | Not recommended: colours are baked in, no values to read, and frame-accurate seeking of mp4 is unreliable. |

Prototype with B against whatever forecast files are public, in parallel with asking
about A.

### Rendering

- On load: fetch manifest and the selected `.bin`, decode in a Web Worker, upload all
  frames as one `texture2DArray` (or a 3-D texture) to the GPU. At 400 × 300 × 73 one
  byte each that is 8.8 MB of GPU memory, fine on phones.
- The field layer samples frames `floor(i)` and `ceil(i)` and mixes by the fraction.
  Scrubbing is a uniform change; no upload, no decode.
- Threshold contour (requirement 1.7): in the fragment shader, using the screen-space
  derivative of the value against the threshold, so it is free and always matches the
  field. No geometry needed.
- Pins: sample the decoded frames on the CPU (kept in the worker as a typed array)
  for the pin's cell across all frames; a 73-point series is instant.
- Drifter overlay (1.8): reuse the layers from `components/map/deck/drifter-map.tsx`
  with the frame index taken from the shared clock; times align by timestamp, not by
  index.

### Rollout

1. New route `app/interactive/forecast/page.tsx` with region and variable in the URL.
2. An MDX component `<ForecastExplorer region="ps" variable="temp_top" />` registered
   where `Video` is registered for MDX, used by the docs pages.
3. Replace `<Video>` page by page in `contents/docs/forecastmovies/*` and
   `contents/docs/highresolutionsubmodels/*` as each pair reaches parity; keep a
   "Download movie" link to the mp4.

## 2. Animated currents

### Approach

GPU particle advection on a u/v texture:

- u and v packed into the R and G channels of one texture (bytes, range in the
  manifest), land flagged in B.
- Particle positions live in a texture or a transform-feedback buffer; each frame a
  shader moves every particle by the sampled velocity, respawning a random fraction
  and any that hit land or leave the view.
- Trails by drawing into a screen-sized texture that fades each frame, composited
  over the map. Trails are cleared while the camera moves and rebuilt when it stops,
  or drawn in world space as short line segments to survive camera motion.

Build or adopt:

| Option | Notes |
| --- | --- |
| **`weatherlayers-gl` `ParticleLayer`** | Mature, deck.gl-native, handles trails, respawn, zoom-dependent density. Check the licence (it has had dual licensing) and its deck.gl 9.4 support before adopting. |
| `deck.gl-particle` | Smaller, MIT, older; check deck.gl 9 / WebGL2 status. |
| Custom layer | A few hundred lines with luma.gl transform feedback. Full control, more to maintain. Worth it if the licences do not fit. |

Decide with a one-day spike: load one monthly u/v field, run each candidate on the
Puget Sound view, measure frame time on a laptop and a phone.

Note on grid: LiveOcean u and v are on staggered, curvilinear-in-places grids. The
pipeline should interpolate both to cell centres on the plaid lat/lon grid and rotate
to east/north before export.

### Data

- Version 1: `currents/monthly/<yyyy-mm>.bin` and `currents/clim/<mm>.bin` from the
  monthly means, surface layer, two bytes per cell. 144 + 12 small files.
- Version 2: hourly forecast u/v as a frame stack in the forecast explorer's format;
  the particle shader samples the two nearest hours.

Land: particles are also clipped by the water mask from `map-layers`.

Reduced motion: `prefers-reduced-motion` switches to a static arrow grid
(`IconLayer` or `LineLayer`), subsampled by zoom.

## 3. Cross-sections and depth

### Sections

Pipeline (`pipeline/oceanpipe/sections.py`):

- Section lines defined in `pipeline/oceanpipe/sections.json` as lists of lat/lon
  waypoints, resampled to about 1 km spacing.
- For each line, month and variable: sample the 30-layer field along the line
  (nearest cell or bilinear), along with layer depths (`z_rho`) and the seabed depth.
- Output per line and variable: one file with all months,
  `months × stations × 30` bytes plus a `stations × 30` depth array per month
  (depths vary with sea surface height; the monthly mean depth is enough). With 200
  stations, 30 layers, 144 months this is under 1 MB per variable before compression.
- Along-section velocity: project u, v onto the local line direction.

Section plot (`components/charts/section-plot.tsx`):

- The model's layers follow the seabed, so each column has its own depths. Draw as a
  mesh of quads (station × layer) with per-vertex values and the colour ramp in the
  shader, on a small WebGL canvas or a deck.gl `OrthographicView`. This keeps colour
  handling identical to the map and makes month scrubbing a buffer swap.
- Seabed as a filled polygon on top; axes, place names and hover crosshair in SVG
  over the canvas, using the existing d3 dependency.
- Linked hover: the section publishes the hovered station index; the map draws a
  marker at that station (`ScatterplotLayer` in `overlayLayers`), and the reverse via
  picking on the section's `PathLayer`.

Drawn lines (later): needs the 3-D monthly fields in the browser. Use Zarr chunks in
the bucket read with `zarrita`, or a small sampling endpoint in `backend/`. Decide
when the preset sections are in use.

### Depth slider

- Pipeline pre-interpolates each monthly 3-D variable to fixed depths (for example
  0, 5, 10, 20, 30, 50, 75, 100, 150, 200 m), one byte grid per depth, 255 where the
  seabed is shallower.
- The browser loads the stack for one month as a 2-D array texture; the slider picks
  and blends between two depth levels the same way the clock blends two times.
- Fits into the PR #102 heatwave page as an extra control ("was the Blob only at the
  surface?"), so coordinate with that work.

## 4. Hypoxia tracker

- Pipeline (`pipeline/oceanpipe/hypoxia.py`): bottom-layer oxygen from the monthly
  files, converted to mg/L, quantised; all 144 months in one frame stack. Area below
  each threshold per region per month computed with true cell areas and written to
  `hypoxia/areas.json`.
- Map: the field layer with the forecast explorer's shader contour at the threshold.
  Because the contour is computed in the shader, switching threshold is a uniform
  change. Hatching, if wanted, is a screen-space pattern in the same shader.
- Chart: `TimeSeriesChart` with a year-overlay mode (x = month, one line per year,
  current year emphasised).
- Regions: same list as PR #102's area averages; move to `places.json` polygons when
  available.

## 5. Bloom timing

- Pipeline (`pipeline/oceanpipe/bloom.py`): the surface `series` step already streams
  every day of phytoplankton. Add a pass that, per cell and year, finds the bloom
  start by the agreed definition and writes one byte grid per year (day of year / 2,
  255 = none), plus regional medians per year in `bloom/regions.json`.
- Map: field layer with a date colour ramp; year selector blends between years on
  the shared clock if played.
- Cell click: daily series for that cell and year come from PR #102's series tiles
  (8 × 8 block averages); state that resolution on the page.
- Chart: start date by year per region, least-squares trend with its confidence
  interval described in the caption.

## Order of work

1. Clock, URL state, `MapPage` layout (small, shared).
2. Hypoxia tracker: smallest new pipeline step, exercises frame stack + shader
   contour + linked chart.
3. Forecast explorer for one region and variable (Puget Sound surface temperature)
   using data option B; then the remaining pairs; then MDX swap.
4. Currents spike and version 1; version 2 inside the forecast explorer.
5. Preset cross-sections; depth slider.
6. Bloom timing.

## Risks

- **Forecast data access** (open question 1) can block section 1 entirely.
- **Full-domain forecast size** may need a coarser grid or tiling.
- **Particle library licence and deck.gl 9 support.**
- **Texture arrays on old mobile GPUs**: WebGL2 is required; fall back to uploading
  two frames at a time.
- **Model bias**: hypoxia areas inherit the low-oxygen bias; the caveat must be
  prominent (requirements 0.10, 4.4).

## Verification

- Pipeline: each new step has a test comparing a sample of its output with values
  read directly through h5py, as `oceanpipe.surface index` does.
- Unit (Vitest): clock (seek, loop, fractional index), URL state round trip,
  frame-stack decoder, section mesh builder, bloom-date colour mapping.
- Interaction: Chrome performance trace while dragging the slider and during
  playback on each page; no frame over 20 ms after load, no network requests while
  scrubbing (check the network panel).
- E2E, if Playwright is added to main: assert control state and URL, not slider
  position or timing.
- Manual: light and dark, phone-sized touch screen, reduced-motion setting, a stale
  forecast manifest, a missing variable file.
