import { decodeHdf5Float32Chunk, gunzipIfNeeded } from "./bytes"
import { decodeBytes, deltaDecode } from "./encoding"
import { buildGrid, type OceanGrid } from "./grid"
import type { GridJson, SstAnomalyManifest, SurfaceManifest } from "./types"

/** Where the pipeline's output is served from (public/data/ocean by default). */
export const OCEAN_DATA_BASE =
  process.env.NEXT_PUBLIC_OCEAN_DATA_BASE ?? "/data/ocean"

/** Proxy to the model output bucket (see next.config.mjs). */
export const SOURCE_PROXY = "/api/cas7/"

const FILL_THRESHOLD = 1e10

async function fetchOk(url: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, init)
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`)
  return res
}

async function fetchBinary(path: string): Promise<Uint8Array> {
  const res = await fetchOk(`${OCEAN_DATA_BASE}/${path}`, {
    cache: "force-cache",
  })
  return gunzipIfNeeded(new Uint8Array(await res.arrayBuffer()))
}

const memo = new Map<string, Promise<unknown>>()
function once<T>(key: string, load: () => Promise<T>): Promise<T> {
  if (!memo.has(key)) {
    const p = load()
    p.catch(() => memo.delete(key)) // let a later call retry
    memo.set(key, p)
  }
  return memo.get(key) as Promise<T>
}

const fetchJson = <T>(path: string) =>
  once(
    path,
    async () =>
      (await fetchOk(`${OCEAN_DATA_BASE}/${path}`)).json() as Promise<T>
  )

export const fetchGrid = (): Promise<OceanGrid> =>
  once("grid", async () => buildGrid(await fetchJson<GridJson>("grid.json")))

// ------------------------------------------------------------ SST anomaly

export const fetchSstManifest = () =>
  fetchJson<SstAnomalyManifest>("sst-anomaly/manifest.json")

/** One year's 12 anomaly frames, quantized (decode with the manifest's encoding). */
export const fetchSstAnomalyYear = (fileIndex: number) =>
  once(`sst-year/${fileIndex}`, async () => {
    const manifest = await fetchSstManifest()
    return fetchBinary(`sst-anomaly/${manifest.anomaly.files[fileIndex]}`)
  })

/** Every year's frames (~8 MB in total), in file order. */
export async function fetchSstAnomalyAll(): Promise<Uint8Array[]> {
  const manifest = await fetchSstManifest()
  return Promise.all(
    manifest.anomaly.files.map((_, i) => fetchSstAnomalyYear(i))
  )
}

export const fetchSstClimatology = () =>
  once("sst-climatology", async () => {
    const manifest = await fetchSstManifest()
    return fetchBinary(`sst-anomaly/${manifest.climatology.file}`)
  })

// --------------------------------------------------------- daily surface

export const fetchSurfaceManifest = () =>
  fetchJson<SurfaceManifest>("surface/manifest.json")

/** [offset, size] of each day's chunk in the source file, flattened. */
export const fetchChunkIndex = (variable: string) =>
  once(`chunk-index/${variable}`, async () => {
    const manifest = await fetchSurfaceManifest()
    const bytes = await fetchBinary(`surface/${manifest.index[variable]}`)
    const copy = bytes.slice() // Float64Array needs an 8-byte-aligned buffer
    return new Float64Array(copy.buffer, 0, copy.byteLength / 8)
  })

function sourceFileForDay(manifest: SurfaceManifest, day: number) {
  let d = day
  for (const f of manifest.files) {
    if (d < f.days) return f.path
    d -= f.days
  }
  throw new RangeError(`day ${day} is outside the data`)
}

/** Crop a full model-grid field to the site's grid; fill values -> NaN. */
export function cropNative(
  native: Float32Array,
  grid: OceanGrid
): Float32Array {
  const nativeCols = grid.nativeShape[1]
  const out = new Float32Array(grid.rows * grid.cols)
  for (let r = 0; r < grid.rows; r++) {
    const src = (r + grid.rowStart) * nativeCols + grid.colStart
    const dst = r * grid.cols
    for (let c = 0; c < grid.cols; c++) {
      const v = native[src + c]
      out[dst + c] = Math.abs(v) > FILL_THRESHOLD ? NaN : v
    }
  }
  return out
}

/**
 * One day of a surface variable at full resolution, read straight out of the
 * model's NetCDF file: an HTTP range request for that day's compressed chunk
 * (~1.1 MB), decoded in the browser.
 */
export async function fetchSurfaceDay(
  variable: string,
  day: number,
  signal?: AbortSignal
): Promise<Float32Array> {
  const [manifest, index, grid] = await Promise.all([
    fetchSurfaceManifest(),
    fetchChunkIndex(variable),
    fetchGrid(),
  ])
  const offset = index[day * 2]
  const size = index[day * 2 + 1]
  const url = SOURCE_PROXY + sourceFileForDay(manifest, day)
  const res = await fetchOk(url, {
    headers: { Range: `bytes=${offset}-${offset + size - 1}` },
    signal,
  })
  if (res.status !== 206) {
    // Without range support this would download a 13-17 GB file.
    void res.body?.cancel()
    throw new Error(`Range requests are not supported by ${url}`)
  }
  const raw = new Uint8Array(await res.arrayBuffer())
  return cropNative(await decodeHdf5Float32Chunk(raw), grid)
}

/**
 * Daily series for the block of cells containing a grid cell
 * (block means: see pipeline/oceanpipe/surface.py).
 */
export async function fetchPointSeries(
  variable: string,
  row: number,
  col: number
): Promise<Float32Array> {
  const manifest = await fetchSurfaceManifest()
  const s = manifest.series
  if (!s || !manifest.variables[variable]?.series) {
    throw new Error(`No series data for ${variable}`)
  }
  const br = Math.floor(row / s.blockSize)
  const bc = Math.floor(col / s.blockSize)
  const ty = Math.floor(br / s.tileSize)
  const tx = Math.floor(bc / s.tileSize)
  const path = s.path
    .replace("{var}", variable)
    .replace("{ty}", String(ty))
    .replace("{tx}", String(tx))
  const tile = await once(`tile/${path}`, async () => {
    const bytes = await fetchBinary(`surface/${path}`)
    return s.delta ? deltaDecode(bytes, manifest.dayCount) : bytes
  })
  const k = (br % s.tileSize) * s.tileSize + (bc % s.tileSize)
  const days = manifest.dayCount
  return decodeBytes(
    tile.subarray(k * days, (k + 1) * days),
    manifest.variables[variable].encoding
  )
}

/** Daily means for each preset region: one Float32Array per region id. */
export const fetchRegionSeries = (variable: string) =>
  once(`regions/${variable}`, async () => {
    const manifest = await fetchSurfaceManifest()
    const rs = manifest.regionSeries
    if (!rs) throw new Error("No region series")
    const bytes = await fetchBinary(
      `surface/${rs.path.replace("{var}", variable)}`
    )
    const values = decodeBytes(bytes, manifest.variables[variable].encoding)
    const n = rs.regions.length
    const out: Record<string, Float32Array> = {}
    rs.regions.forEach((id, r) => {
      const series = new Float32Array(manifest.dayCount)
      for (let d = 0; d < manifest.dayCount; d++) series[d] = values[d * n + r]
      out[id] = series
    })
    return out
  })

/**
 * SWR keys for ocean data: ["ocean", kind, ...args]. The global SWR fetcher
 * (providers/swr) hands these to oceanFetcher.
 */
export type OceanKey =
  | readonly ["ocean", "grid"]
  | readonly ["ocean", "sst-manifest"]
  | readonly ["ocean", "sst-year", number]
  | readonly ["ocean", "sst-all"]
  | readonly ["ocean", "sst-climatology"]
  | readonly ["ocean", "surface-manifest"]
  | readonly ["ocean", "point-series", string, number, number]
  /** cells as "row,col;row,col" */
  | readonly ["ocean", "point-series-many", string, string]
  | readonly ["ocean", "region-series", string]

export function oceanFetcher(key: OceanKey): Promise<unknown> {
  switch (key[1]) {
    case "grid":
      return fetchGrid()
    case "sst-manifest":
      return fetchSstManifest()
    case "sst-year":
      return fetchSstAnomalyYear(key[2])
    case "sst-all":
      return fetchSstAnomalyAll()
    case "sst-climatology":
      return fetchSstClimatology()
    case "surface-manifest":
      return fetchSurfaceManifest()
    case "point-series":
      return fetchPointSeries(key[2], key[3], key[4])
    case "point-series-many":
      return Promise.all(
        key[3]
          .split(";")
          .filter(Boolean)
          .map((rc) => {
            const [row, col] = rc.split(",").map(Number)
            return fetchPointSeries(key[2], row, col)
          })
      )
    case "region-series":
      return fetchRegionSeries(key[2])
  }
}
