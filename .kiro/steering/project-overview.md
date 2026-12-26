# Project Overview

This is an oceanography visualization website built at the University of Washington. It renders real-time drifter forecast data on interactive deck.gl maps (WebGL) with 3D terrain and a draped vector basemap.

## Stack

- **Next.js 16.1.1** (App Router, Turbopack dev server) — pinned
- **React 19**
- **TypeScript 5.9** — `strict: true`, `moduleResolution: "bundler"`
- **deck.gl 9.4** (`@deck.gl/react`, `core`, `layers`, `geo-layers`, `extensions`) — all map rendering; see `deckgl-and-map-patterns.md`
- **loaders.gl 4** (`@loaders.gl/mvt`) — reads the vector tiles for the water masks
- **Tailwind CSS v4** — `@import "tailwindcss"` syntax, no `tailwind.config.js`; config is in `styles/globals.css` via `@theme inline`
- **shadcn/ui-style components on Radix primitives** — source files in `components/ui/` over `@radix-ui/react-*` (slider, toggle-group, select, dialog, tabs, ...), styled with the tokens; see `styling-patterns.md`. `@radix-ui/themes` has been removed; do not add it back.
- **SWR 2** — all client-side data fetching; global config in `providers/swr/index.tsx`
- **Vitest 4 + Testing Library + MSW 2** — tests
- **Storybook 10 (`@storybook/nextjs-vite`)** — component stories in `stories/`
- **pnpm 10, Node ^22**

## Domain

Raw forecast data is `Track[]` (arrays of x/y coordinate sequences per drifter). The pipeline is:

1. `fetchData()` — fetches `/api/forecast/drifters/` (the data service, which caches the S3 files for the day)
2. `buildTrackBuffer()` — interpolates `Track[]` with a Catmull-Rom spline (`sampleSpline` in `interpolate.ts`, 10 frames per hourly step) straight into a `TrackBuffer`: one drifter-major `Float32Array` of `[lng, lat]`
3. The frame/slider value indexes into it: drifter `d` at frame `f` is at `positionIndex(tracks, d, f)`
4. The map (`components/map/deck/drifter-map.tsx`) also lays it out frame by frame once, and deck.gl layers read the current frame's buffer directly — deck.gl does the projection

Keep this path free of per-point objects: a forecast is ~1.5 M positions, and building GeoJSON for them took seconds and over a GB of memory.

Dataset filenames (hardcoded in feature components): `PS_tracks.json`/`PS_times.json` (Puget Sound), `wgh0_tracks.json`/`wgh0_times.json` (Willapa & Grays).

## Key API Rewrites

- `/api/liveocean-web/:file` → `https://s3.kopah.uw.edu/liveocean-web/:file`
- `/api/forecast/drifters/:file` → the data service in `backend/` (Google Cloud Run by default; set `BACKEND_URL=http://localhost:8080` to use a local one, see README.md)
- `/api/cas7/:path*` → `https://s3.kopah.uw.edu/cas7-t0-x4b/:path*` (model output, read with HTTP range requests)

## Ocean explorer pages

`app/interactive/ocean/` (Marine Heatwaves, Daily Ocean Surface Explorer, Hypoxia Tracker) draw gridded model fields on the deck.gl map:

- `backend/oceanpipe/` (Python) writes the data to `public/data/ocean/` (git-ignored; `pnpm run ocean:data`)
- `lib/ocean/` reads it in the browser; daily fields are fetched and decoded in a Web Worker (`surface-worker.ts`)
- The Daily Ocean Surface Explorer plays through time with `useSurfacePlayback` (`app/interactive/ocean/surface/`): a `requestAnimationFrame` playhead in fractional days, blending two fields on the GPU (`FieldMap`'s `valuesNext` / `blend`). The fields are the pipeline's half-resolution month files (`surface/frames/`, read by `lib/ocean/surface-frames*.ts`) where they exist, whole days otherwise; paused, the page shows the full-resolution day (`useSurfaceDay`)
- `components/map/deck/field-layer.ts` colours a field on the GPU; `water-mask.ts` keeps it off the land (masked by the basemap's water polygons); `field-map.tsx` adds pins, hover and a region outline
- `lib/ocean/model-check.ts` + `components/map/model-check.tsx`: the "model check", how far LiveOcean is from bottle casts. Pages pass `check={checkSpec({ variable, level, month })}` to `ClientFieldMap`, which adds the note under the legend and the dots. Data: `public/data/model-check.json`, from `pnpm run modelcheck:build` (run it again when the `combined_bottle_*` files change)
- `app/interactive/ocean/forecast/briefing.ts` writes the forecast in words by rules (after SumTime), not with a language model
- `components/charts/` holds the d3 charts (`TimeSeriesChart`, `TimelineStrip`, `MonthMatrix`, `CastChart`, `ColorLegend`)
