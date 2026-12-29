/**
 * The latest LiveOcean three-day forecast, as written by the pipeline's
 * forecast step (backend/oceanpipe/forecast.py):
 *
 *   forecast/latest.json                 which forecast is newest
 *   forecast/<date>/manifest.json        what is in it (ForecastManifest)
 *   forecast/<date>/<region>/grid.json   the region's grid
 *   forecast/<date>/<region>/<var>/<level>/<step>.bin.gz
 *                                        one frame: a byte per cell
 *
 *   forecast/<date>/<region>/depth.bin.gz
 *                                        the model's sea floor
 *
 * Frames are kept as bytes (a full-region frame is ~620 KB; as floats it
 * would be four times that) and decoded when drawn or read.
 */

import { gunzipIfNeeded } from "./bytes"
import { decodeTable, NO_DATA } from "./encoding"
import { OCEAN_DATA_BASE } from "./fetchers"
import { buildGrid, type OceanGrid } from "./grid"
import { decodeUint16 } from "./sections"
import type { Encoding, Encoding16, GridJson } from "./types"

export interface ForecastSeries {
  /** hours after the forecast's start, one per step */
  hours: number[]
  /** default colour range for this forecast: 2nd-98th percentile */
  range: [number, number] | null
  /** area averages per step, by region id (null where there is no water) */
  regions: Record<string, (number | null)[]>
}

export interface ForecastRegion {
  label: string
  grid: string
  shape: [number, number]
  levels: string[]
  /** by variable, then level */
  series: Record<string, Record<string, ForecastSeries>>
  /** what a cross-section is made from: more depths than there are maps of */
  sections: {
    /** from the surface down, "bottom" last */
    levels: string[]
    /** of every frame but a surface that is hourly */
    hours: number[]
    depth: { file: string; encoding: Encoding16 }
  }
}

export interface TideSeries {
  id: string
  label: string
  lat: number
  lon: number
  /** sea level (m), hourly from the start */
  values: number[]
}

export interface ForecastManifest {
  title: string
  model: string
  /** the forecast's date, e.g. "2026-12-21" */
  date: string
  /** ISO time of the first step (UTC) */
  start: string
  source: string
  variables: Record<string, { encoding: Encoding }>
  path: string
  regions: Record<string, ForecastRegion>
  tides?: TideSeries[]
  /** each forecast day's mean field, for the outlook */
  daily?: {
    path: string
    region: string
    /** by variable, then level: the days that have a file */
    series: Record<string, Record<string, number[]>>
  }
}

const FORECAST_BASE = `${OCEAN_DATA_BASE}/forecast`

async function fetchOk(url: string, init?: RequestInit) {
  const res = await fetch(url, init)
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`)
  return res
}

/**
 * The newest forecast's manifest. `latest.json` changes once a day, and the
 * bucket lets caches keep a file for an hour, so the address changes every
 * ten minutes to get past them.
 */
export async function fetchLatestForecast(): Promise<ForecastManifest> {
  const bucket = Math.floor(Date.now() / 600_000)
  const latest = (await (
    await fetchOk(`${FORECAST_BASE}/latest.json?v=${bucket}`, {
      cache: "no-store",
    })
  ).json()) as { date: string; manifest: string }
  return (await (
    await fetchOk(`${FORECAST_BASE}/${latest.manifest}`)
  ).json()) as ForecastManifest
}

const grids = new Map<string, Promise<OceanGrid>>()

/** A region's grid, from the forecast's own folder. */
export function fetchForecastGrid(
  manifest: ForecastManifest,
  region: string
): Promise<OceanGrid> {
  const url = `${FORECAST_BASE}/${manifest.date}/${manifest.regions[region].grid}`
  let p = grids.get(url)
  if (!p) {
    p = fetchOk(url)
      .then((r) => r.json() as Promise<GridJson>)
      .then(buildGrid)
    p.catch(() => grids.delete(url))
    grids.set(url, p)
  }
  return p
}

/** How deep the model's sea is in each cell of a region, m; NaN on land */
export async function fetchForecastDepth(
  manifest: ForecastManifest,
  region: string
): Promise<Float32Array> {
  const { depth } = manifest.regions[region].sections
  const res = await fetchOk(`${FORECAST_BASE}/${manifest.date}/${depth.file}`)
  return decodeUint16(
    await gunzipIfNeeded(new Uint8Array(await res.arrayBuffer())),
    depth.encoding
  )
}

export interface FrameKey {
  region: string
  variable: string
  level: string
  step: number
}

export const frameId = (date: string, k: FrameKey) =>
  `${date}/${k.region}/${k.variable}/${k.level}/${k.step}`

export const frameUrl = (manifest: ForecastManifest, k: FrameKey) =>
  `${FORECAST_BASE}/${manifest.date}/${manifest.path
    .replace("{region}", k.region)
    .replace("{var}", k.variable)
    .replace("{level}", k.level)
    .replace("{step}", String(k.step).padStart(2, "0"))}`

/**
 * Frames as bytes, newest use last. 400 full-region frames is ~250 MB at
 * most; most are far smaller (land compresses away, and the nested grid is
 * a sixth of the size).
 */
const MAX_FRAMES = 400
const bytes = new Map<string, Uint8Array>()
const pending = new Map<string, Promise<Uint8Array>>()
const failed = new Set<string>()

function remember(id: string, b: Uint8Array) {
  bytes.delete(id)
  bytes.set(id, b)
  while (bytes.size > MAX_FRAMES) {
    bytes.delete(bytes.keys().next().value as string)
  }
}

/** Fetch a frame's bytes (once; concurrent calls share the request). */
export function loadFrame(
  manifest: ForecastManifest,
  k: FrameKey
): Promise<Uint8Array> {
  const id = frameId(manifest.date, k)
  const have = bytes.get(id)
  if (have) {
    // Asked for again: it is not the next to go
    remember(id, have)
    return Promise.resolve(have)
  }
  let p = pending.get(id)
  if (!p) {
    p = fetchOk(frameUrl(manifest, k), { cache: "force-cache" })
      .then(async (r) => gunzipIfNeeded(new Uint8Array(await r.arrayBuffer())))
      .then(
        (b) => {
          pending.delete(id)
          failed.delete(id)
          remember(id, b)
          return b
        },
        (e: unknown) => {
          pending.delete(id)
          failed.add(id)
          throw e
        }
      )
    pending.set(id, p)
  }
  return p
}

/** A frame's bytes if they are in memory, without fetching. */
export function peekFrame(
  manifest: ForecastManifest,
  k: FrameKey
): Uint8Array | "error" | null {
  const id = frameId(manifest.date, k)
  if (failed.has(id)) return "error"
  return bytes.get(id) ?? null
}

/** Frames being fetched now: prefetching stops at this many. */
export const inFlight = () => pending.size

const tables = new WeakMap<Encoding, Float32Array>()
function tableFor(encoding: Encoding) {
  let t = tables.get(encoding)
  if (!t) tables.set(encoding, (t = decodeTable(encoding)))
  return t
}

/**
 * Decoded frames, most recent last: the two on the map and a few around
 * them. Keyed by the bytes, so a frame is decoded once while it is in use.
 */
const decoded = new Map<Uint8Array, Float32Array>()
const MAX_DECODED = 6

export function decodeFrame(b: Uint8Array, encoding: Encoding): Float32Array {
  let out = decoded.get(b)
  if (out) {
    decoded.delete(b)
  } else {
    const table = tableFor(encoding)
    out = new Float32Array(b.length)
    for (let i = 0; i < b.length; i++) out[i] = table[b[i]]
  }
  decoded.set(b, out)
  while (decoded.size > MAX_DECODED) {
    decoded.delete(decoded.keys().next().value as Uint8Array)
  }
  return out
}

/** One cell's value in a frame (NaN for no data), without decoding the rest. */
export function cellValue(
  b: Uint8Array,
  encoding: Encoding,
  index: number
): number {
  const q = b[index]
  return q === NO_DATA || q === undefined ? NaN : tableFor(encoding)[q]
}

/**
 * The step at or before an hour and how far it is to the next one (0..1),
 * for blending between frames that are 1 or 4 hours apart.
 */
export function bracket(
  hours: number[],
  hour: number
): { step: number; next: number; blend: number } {
  const last = hours.length - 1
  if (hour <= hours[0]) return { step: 0, next: 0, blend: 0 }
  if (hour >= hours[last]) return { step: last, next: last, blend: 0 }
  let lo = 0
  let hi = last
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (hours[mid] <= hour) lo = mid
    else hi = mid
  }
  const blend = (hour - hours[lo]) / (hours[hi] - hours[lo])
  return blend === 0
    ? { step: lo, next: lo, blend: 0 }
    : { step: lo, next: hi, blend }
}

/** Value at an hour, linear between steps; NaN where either step is missing. */
export function interpolateAt(
  hours: number[],
  values: ArrayLike<number | null>,
  hour: number
): number {
  const { step, next, blend } = bracket(hours, hour)
  const a = values[step] ?? NaN
  const b = values[next] ?? NaN
  return blend === 0 ? a : a + (b - a) * blend
}

/**
 * Sea level and wind at the forecast movies' moorings, hourly from the
 * forecast's start (backend/oceanpipe/moorings.py).
 */
export interface MooringWind {
  /** towards the east and north, m/s; null for an hour without wind */
  u: (number | null)[]
  v: (number | null)[]
  /** where each hour's wind is from */
  source: ("forecast" | "observed" | null)[]
  forecast: { office: string | null; updated: string | null }
  /** the station that measured the hours before the forecast */
  station: { id: string; name: string } | null
}

export interface Mooring {
  label: string
  lat: number
  lon: number
  /** wind speed drawn as long as the circle's radius, knots */
  knots: number
  /** sea level, m */
  zeta: number[]
  wind: MooringWind | null
}

export interface ForecastMoorings {
  date: string
  start: string
  hours: number
  moorings: Record<string, Mooring>
}

/** The forecast's moorings, or null for a forecast written without them. */
export async function fetchMoorings(
  manifest: ForecastManifest
): Promise<ForecastMoorings | null> {
  const res = await fetch(`${FORECAST_BASE}/${manifest.date}/moorings.json`)
  if (res.status === 404 || res.status === 403) return null
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for moorings`)
  return (await res.json()) as ForecastMoorings
}

/** The manifest of the forecast of a date ("2026-12-20"), or null if it is gone. */
export async function fetchForecastManifest(
  date: string
): Promise<ForecastManifest | null> {
  const res = await fetch(`${FORECAST_BASE}/${date}/manifest.json`)
  if (res.status === 404 || res.status === 403) return null
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${date}`)
  return (await res.json()) as ForecastManifest
}
