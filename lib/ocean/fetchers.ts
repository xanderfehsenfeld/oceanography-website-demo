import { gunzipIfNeeded } from "./bytes"
import { decodeBytes, deltaDecode } from "./encoding"
import { buildGrid, type OceanGrid } from "./grid"
import { decodeUint16, readFloat32 } from "./sections"
import { loadChunkOffThread } from "./surface-decoder"
import type {
  BloomManifest,
  BloomStats,
  CurrentsManifest,
  GridJson,
  HypoxiaAreas,
  HypoxiaManifest,
  SectionsManifest,
  SectionVariable,
  SstAnomalyManifest,
  SurfaceFramesManifest,
  SurfaceManifest,
} from "./types"

/**
 * Where the pipeline's output is served from: the bucket the `ocean-pipeline`
 * Cloud Run job writes to (see backend/oceanpipe/README.md). Set
 * NEXT_PUBLIC_OCEAN_DATA_BASE=/data/ocean to use output generated on your
 * machine (public/data/ocean) instead.
 */
export const OCEAN_DATA_BASE =
  process.env.NEXT_PUBLIC_OCEAN_DATA_BASE ??
  "https://storage.googleapis.com/oceanography-gis-ocean-data/ocean"

/** Proxy to the model output bucket (see next.config.mjs). */
export const SOURCE_PROXY = "/api/cas7/"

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

// ---------------------------------------------------------- bottom oxygen

export const fetchHypoxiaManifest = () =>
  fetchJson<HypoxiaManifest>("hypoxia/manifest.json")

export const fetchHypoxiaAreas = async () =>
  fetchJson<HypoxiaAreas>(`hypoxia/${(await fetchHypoxiaManifest()).areas}`)

/** One year's 12 bottom-oxygen frames, quantized. */
export const fetchHypoxiaYear = (fileIndex: number) =>
  once(`hypoxia-year/${fileIndex}`, async () => {
    const manifest = await fetchHypoxiaManifest()
    return fetchBinary(`hypoxia/${manifest.oxygen.files[fileIndex]}`)
  })

/** Depth of the sea floor at each cell, quantized. */
export const fetchHypoxiaDepth = () =>
  once("hypoxia-depth", async () => {
    const manifest = await fetchHypoxiaManifest()
    return fetchBinary(`hypoxia/${manifest.depth.file}`)
  })

// ------------------------------------------------------ spring bloom timing

export const fetchBloomManifest = () =>
  fetchJson<BloomManifest>("bloom/manifest.json")

export const fetchBloomStats = async () =>
  fetchJson<BloomStats>(`bloom/${(await fetchBloomManifest()).stats}`)

/** One year's map of bloom start days, as bytes (see lib/ocean/bloom.ts). */
export const fetchBloomYear = (fileIndex: number) =>
  once(`bloom-year/${fileIndex}`, async () => {
    const manifest = await fetchBloomManifest()
    return fetchBinary(`bloom/${manifest.start.files[fileIndex]}`)
  })

/** Each cell's median start day over the years, as bytes. */
export const fetchBloomMedian = () =>
  once("bloom-median", async () => {
    const manifest = await fetchBloomManifest()
    return fetchBinary(`bloom/${manifest.median.file}`)
  })

/**
 * The detection run on the 8 x 8-cell block averages that the surface
 * series tiles hold: start day (bytes) and threshold for every year and
 * block, year-major.
 */
export const fetchBloomBlocks = () =>
  once("bloom-blocks", async () => {
    const { blocks } = await fetchBloomManifest()
    const [start, threshold] = await Promise.all([
      fetchBinary(`bloom/${blocks.start}`),
      fetchBinary(`bloom/${blocks.threshold}`),
    ])
    return { start, threshold: readFloat32(threshold) }
  })

// -------------------------------------------------------- surface currents

export const fetchCurrentsManifest = () =>
  fetchJson<CurrentsManifest>("currents/manifest.json")

/** One year's 12 frames of surface current (east and north bytes). */
export const fetchCurrentsYear = (fileIndex: number) =>
  once(`currents-year/${fileIndex}`, async () => {
    const manifest = await fetchCurrentsManifest()
    return fetchBinary(`currents/${manifest.files[fileIndex]}`)
  })

/** The 12 climatological months of surface current. */
export const fetchCurrentsClimatology = () =>
  once("currents-climatology", async () => {
    const manifest = await fetchCurrentsManifest()
    if (!manifest.climatology) throw new Error("No climatology")
    return fetchBinary(`currents/${manifest.climatology.file}`)
  })

// ------------------------------------------------- water-column sections

export const fetchSectionsManifest = () =>
  fetchJson<SectionsManifest>("sections/manifest.json")

async function sectionById(id: string) {
  const manifest = await fetchSectionsManifest()
  const section = manifest.sections.find((s) => s.id === id)
  if (!section) throw new Error(`No section ${id}`)
  return { manifest, section }
}

/** Depth of every layer's centre at every station (stations x layers), m. */
export const fetchSectionDepths = (id: string) =>
  once(`section-depths/${id}`, async () => {
    const { section } = await sectionById(id)
    return readFloat32(await fetchBinary(`sections/${section.depths}`))
  })

/**
 * Every month of one variable along one section, decoded: the months, then
 * the climatological months, each stations x layers.
 */
export const fetchSectionValues = (id: string, variable: SectionVariable) =>
  once(`section-values/${id}/${variable}`, async () => {
    const { manifest, section } = await sectionById(id)
    return decodeUint16(
      await fetchBinary(`sections/${section.files[variable]}`),
      manifest.variables[variable].encoding
    )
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

/**
 * One day of a surface variable at full resolution, read straight out of the
 * model's NetCDF file: an HTTP range request for that day's compressed chunk
 * (~1.1 MB), fetched and decoded in a Web Worker.
 */
export async function fetchSurfaceDay(
  variable: string,
  day: number
): Promise<Float32Array> {
  // All three are cached after the first call; the index needs the manifest,
  // the grid doesn't, so it loads alongside.
  const [manifest, index, grid] = await Promise.all([
    fetchSurfaceManifest(),
    fetchChunkIndex(variable),
    fetchGrid(),
  ])
  return loadChunkOffThread({
    url: SOURCE_PROXY + sourceFileForDay(manifest, day),
    offset: index[day * 2],
    size: index[day * 2 + 1],
    nativeCols: grid.nativeShape[1],
    rowStart: grid.rowStart,
    colStart: grid.colStart,
    rows: grid.rows,
    cols: grid.cols,
  })
}

/**
 * Daily series for the block of cells containing a grid cell
 * (block means: see backend/oceanpipe/surface.py).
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

// ------------------------------------------- daily surface, for playback

/**
 * The manifest of the half-resolution playback frames, or null when they
 * have not been published (the pipeline's `surface_frames` step has not
 * run): playback then reads whole days, as the paused explorer does.
 */
export const fetchSurfaceFramesManifest = () =>
  once("surface-frames-manifest", async () => {
    const res = await fetch(`${OCEAN_DATA_BASE}/surface/frames/manifest.json`)
    return res.ok ? ((await res.json()) as SurfaceFramesManifest) : null
  })

/** Where one variable's month of playback frames is. */
export const surfaceFrameMonthUrl = (
  manifest: SurfaceFramesManifest,
  variable: string,
  month: string
) =>
  `${OCEAN_DATA_BASE}/surface/frames/${manifest.path
    .replace("{var}", variable)
    .replace("{month}", month)}`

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
  | readonly ["ocean", "hypoxia-manifest"]
  | readonly ["ocean", "hypoxia-areas"]
  | readonly ["ocean", "hypoxia-year", number]
  | readonly ["ocean", "hypoxia-depth"]
  | readonly ["ocean", "bloom-manifest"]
  | readonly ["ocean", "bloom-stats"]
  | readonly ["ocean", "bloom-median"]
  | readonly ["ocean", "bloom-blocks"]
  | readonly ["ocean", "currents-manifest"]
  | readonly ["ocean", "currents-climatology"]
  | readonly ["ocean", "sections-manifest"]
  | readonly ["ocean", "section-depths", string]
  | readonly ["ocean", "section-values", string, SectionVariable]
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
    case "hypoxia-manifest":
      return fetchHypoxiaManifest()
    case "hypoxia-areas":
      return fetchHypoxiaAreas()
    case "hypoxia-year":
      return fetchHypoxiaYear(key[2])
    case "hypoxia-depth":
      return fetchHypoxiaDepth()
    case "bloom-manifest":
      return fetchBloomManifest()
    case "bloom-stats":
      return fetchBloomStats()
    case "bloom-median":
      return fetchBloomMedian()
    case "bloom-blocks":
      return fetchBloomBlocks()
    case "currents-manifest":
      return fetchCurrentsManifest()
    case "currents-climatology":
      return fetchCurrentsClimatology()
    case "sections-manifest":
      return fetchSectionsManifest()
    case "section-depths":
      return fetchSectionDepths(key[2])
    case "section-values":
      return fetchSectionValues(key[2], key[3])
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
