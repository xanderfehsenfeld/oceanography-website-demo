# Data Fetching Patterns

## Architecture

Data flows through three layers:

1. **API routes / rewrites** — `next.config.mjs` proxies external backends to avoid CORS:
   - `/api/liveocean-web/:file` → UW S3 bucket (static track/time JSON files)
   - `/api/forecast/drifters/:file` — Google Cloud Run (live forecast endpoint)
   - `/api/ask` — Google Cloud Run (the assistant, `app/interactive/ask/`; off unless the backend has a Claude or Gemini key; `/api/ask/plumes` is the river plumes on its map. A production build reads the answers from the backend itself, `NEXT_PUBLIC_ANSWERS_URL`, as Netlify cuts them off after 30 seconds)

2. **Fetch functions** in `app/interactive/fetchData.ts` — pure async functions that hit the API routes
3. **`useFetchData` hook** — wraps fetch functions with SWR for caching and loading state

## SWR Pattern

Always wrap data fetching in a `useSWR` call via `useFetchData`:

```ts
// useFetchData.ts
export const fetchDataKey = (tracksFilename: string, timesFilename: string) =>
  ['fetchData', tracksFilename, timesFilename] as const

export const useFetchData = (tracksFilename: string, timesFilename: string) => {
  const { data, isLoading } = useSWR(
    fetchDataKey(tracksFilename, timesFilename),
    ([_key, tracks, times]) => fetchData(tracks, times)
  )
  return { tracks: data?.tracks ?? EMPTY_TRACKS, times: data?.times ?? [], isLoading }
}
```

Key format is a tuple `['fetchData', ...args]` — the string prefix lets the global SWR fetcher in `providers/swr` dispatch correctly. The hook passes the same fetcher itself, so it also works without the provider (as in the component tests).

## Why not render the drifters on the server

The map is WebGL and only renders in the browser, and the interpolated data (~11.6 MB of float32 for Puget Sound) is bigger than the raw forecast, so interpolating on the server would make the download worse. Keep the response small (the data service gzips it and allows 5 minutes of caching) and the client work cheap (see the next section).

## Fetch Function Conventions

```ts
export const fetchData = async (
  tracksFilename: string,
  timesFilename: string
): Promise<IMapDataProps> => { ... }  // throws if the response is not ok
```

Do not add `force-cache` to live forecast requests; the data service sets `Cache-Control` itself.

## Interpolation

`buildTrackBuffer` (in `trackBuffer.ts`) interpolates each track with `sampleSpline` (`interpolate.ts`): d3's centripetal Catmull-Rom curve (`curveCatmullRom.alpha(0.5)`) is drawn into a small context object that samples each Bezier segment straight into the `Float32Array`. For Puget Sound (2016 drifters × 73 steps → 721 frames) this takes ~50 ms. Do not go back to building GeoJSON features per point: that took 2–3 s and over a GB of memory.

### Keeping the paths off the land

The forecast has one point an hour, so a curve through the points can cut across a peninsula. `LandRouter` (`avoidLand.ts`) replaces each hourly step that crosses land with a short way round through the water (A* on a grid; the method of the R package [pathroutr](https://github.com/jmlondon/pathroutr)). The forecast's own points never move, and land is expensive, not forbidden, because some of those points are on the map's land (the model's coastline is coarser).

- The land comes from `public/data/land-mask.bin` (cells of ~50 m, format in `landMask.ts`), built from the basemap's water tiles by `pnpm run landmask:build`. Run it again when the basemap's tiles change, or with larger `BOUNDS` when drifters are released elsewhere: outside the mask nothing counts as land.
- This takes 1.5–2 s for Puget Sound, so `buildTracks` runs it in a worker (`tracks.worker.ts`). Without the mask the plain curves are drawn; without a worker it runs on the main thread.

## Domain Types

Core types in `app/interactive/trackBuffer.ts` (also exported by `fetchData.ts`) and `app/interactive/drifters/pugetsound/types.ts`:

```ts
// Raw forecast data from the API; values arrive as strings, e.g. "-122.895"
interface Track { x: (number | string)[]; y: (number | string)[] }  // x = longitudes, y = latitudes

// Processed: every drifter's interpolated positions in one flat array
interface TrackBuffer {
  frameCount: number
  drifterCount: number
  positions: Float32Array  // drifter-major [lng, lat]; use positionIndex(tracks, drifter, frame)
}

// What useFetchData returns (EMPTY_TRACKS until loaded)
interface IMapDataProps {
  tracks: TrackBuffer
  times: string[]  // one formatted label per frame, e.g. "Jan 11, 2026, 4:00 PM"
}
```

A drifter's id is its index in the track list (`0 … drifterCount - 1`).

## Loading States

Always track two loading phases separately:
- `isLoadingTracks` — SWR data not yet available
- `isLoadingRender` — the map has not received data yet (cleared by the map's `onLoadData` callback, which fires once it has drifters to draw)
- Combined: `const isLoading = isLoadingTracks || isLoadingRender`

Show `<Skeleton loading={isLoading}>` from `@/components/ui/skeleton` on time display and controls. Pause playback while loading (`setPlaybackSpeed(0)`), auto-start when ready.

## Time Data

Time strings from the API look like `"01/11/2026 - 04PM PST"`. The parsing/interpolation pipeline:
1. Normalize the string (replace separators, add `:00`, strip timezone)
2. Parse with `new Date(normalized)`
3. Interpolate using `d3.interpolateDate` (10 labels per step, one per frame) — `interpolateTimes` in `fetchData.ts`
4. Format with `Intl.DateTimeFormat` in `"America/Los_Angeles"` timezone

Always display times in the `America/Los_Angeles` timezone.

## SWR Global Config

SWR global config is in `providers/swr/index.tsx`:
- `revalidateOnFocus: false` — prevents unnecessary refetches on window focus
- Custom fetcher that reads the `'fetchData'` key prefix to call the right function

Do not configure SWR fetcher options per-call. Use the global config.
