/**
 * The terrain tile set's manifest, and the rules for choosing tiles from it.
 *
 * From version 2 the tile set (built by tiles/terrain in this repository,
 * served from github.com/xanderfehsenfeld/terrain-tiles) publishes
 * `manifest.json` next to the tiles. It lists which tiles exist at
 * each zoom and whether each is inland, shore or all sea, so the map never
 * asks for a tile that is not there and can spend detail where the water is.
 *
 * Version 3 has the same index but its own tile files: `tiles` gives their
 * address ({z}/{x}/{y}.bin) and `encoding` how they hold heights (hq16.ts).
 * Version 2 tiles are Terrarium PNGs at the address the map was given.
 *
 * The first version had no manifest: zooms 5-11, a missing tile is open
 * water. When the manifest is absent (or of a version this code does not
 * know) the map behaves as it did then; see `terrainMode`.
 */

import type { TileEncoding } from "./terrain-pipeline"

/** L inland, S shore (land and sea), W all sea, "." no tile */
export type TileKind = "L" | "S" | "W" | "."

export interface TileIndex {
  x: number
  y: number
  z: number
}

interface ZoomGrid {
  x: number
  y: number
  w: number
  h: number
  rows: string[]
}

export interface TerrainAttribution {
  name: string
  url: string
  licence?: string
}

export interface TerrainManifest {
  version: 2 | 3
  /** Tile address relative to the manifest, e.g. "{z}/{x}/{y}.bin"; version 3 */
  tiles?: string
  encoding: TileEncoding
  minzoom: number
  maxzoom: number
  /** Highest zoom built for the whole area */
  baseZoom: number
  /** Heights below 0 are real depths */
  bathymetry: boolean
  index: { zooms: Record<string, ZoomGrid> }
  attribution: TerrainAttribution[]
}

const isGrid = (g: unknown): g is ZoomGrid => {
  const grid = g as ZoomGrid
  return (
    !!grid &&
    Number.isInteger(grid.x) &&
    Number.isInteger(grid.y) &&
    Number.isInteger(grid.w) &&
    Number.isInteger(grid.h) &&
    Array.isArray(grid.rows) &&
    grid.rows.length === grid.h &&
    grid.rows.every((row) => typeof row === "string" && row.length === grid.w)
  )
}

/** The manifest if `json` is a usable version 2 or 3 manifest, otherwise null. */
export function parseManifest(json: unknown): TerrainManifest | null {
  const m = json as Partial<TerrainManifest> | null
  if (!m || typeof m !== "object" || (m.version !== 2 && m.version !== 3))
    return null
  if (
    m.version === 3 &&
    (typeof m.tiles !== "string" ||
      !/^\{z\}\/\{x\}\/\{y\}\.\w+$/.test(m.tiles) ||
      m.encoding !== "hq16")
  )
    return null
  const zooms = m.index?.zooms
  if (!zooms || typeof zooms !== "object") return null
  if (!Number.isInteger(m.minzoom) || !Number.isInteger(m.maxzoom)) return null
  for (let z = m.minzoom!; z <= m.maxzoom!; z++)
    if (!isGrid(zooms[z])) return null
  return {
    version: m.version,
    ...(m.version === 3 ? { tiles: m.tiles } : {}),
    encoding: m.version === 3 ? "hq16" : "terrarium",
    minzoom: m.minzoom!,
    maxzoom: m.maxzoom!,
    baseZoom: Number.isInteger(m.baseZoom) ? m.baseZoom! : m.maxzoom!,
    bathymetry: m.bathymetry === true,
    index: { zooms },
    attribution: Array.isArray(m.attribution)
      ? m.attribution.filter(
          (a) => a && typeof a.name === "string" && typeof a.url === "string"
        )
      : [],
  }
}

export function tileKind(
  manifest: TerrainManifest,
  { x, y, z }: TileIndex
): TileKind {
  const grid = manifest.index.zooms[z]
  if (!grid) return "."
  const i = x - grid.x
  const j = y - grid.y
  if (i < 0 || j < 0 || i >= grid.w || j >= grid.h) return "."
  return grid.rows[j][i] as TileKind
}

/**
 * How far each kind of tile is refined. Shore and inland tiles follow the
 * camera as far as the tile set has them (inland ones are meshed coarser,
 * see terrain-pipeline.ts); all-sea tiles, flat in the land mesh, stay
 * coarser: there is nothing on them to refine. `lag` is how many zooms behind the camera a kind stays; inland
 * tiles have none, as the basemap texture deck.gl drapes on a tile is sized
 * by how far behind the camera the tile is.
 */
export interface RefinementRules {
  /** Shore tiles; left out, they go as far as the tile set does */
  shore?: { lag: number; maxZoom: number }
  inland: { lag: number; maxZoom: number }
  sea: { lag: number; maxZoom: number }
}

export const LAND_RULES: RefinementRules = {
  inland: { lag: 0, maxZoom: Infinity },
  sea: { lag: 2, maxZoom: 9 },
}

/**
 * The same for the sea floor, where the kinds swap roles: all-sea tiles
 * carry the relief, and inland tiles carry none (they are never loaded for
 * the floor, see terrain.ts), so they stay as coarse as they come. The floor
 * is seen through water, a zoom behind the camera is plenty, and the
 * soundings are built no finer than zoom 12 (the tile set's zoom 13 is
 * chosen for its land).
 */
export const FLOOR_RULES: RefinementRules = {
  shore: { lag: 1, maxZoom: 12 },
  inland: { lag: 99, maxZoom: 0 },
  sea: { lag: 1, maxZoom: 12 },
}

const stopZoom = (
  kind: TileKind,
  targetZoom: number,
  manifest: TerrainManifest,
  rules: RefinementRules
) => {
  if (kind === "S" && !rules.shore)
    return Math.min(targetZoom, manifest.maxzoom)
  const { lag, maxZoom } =
    kind === "S" ? rules.shore! : kind === "L" ? rules.inland : rules.sea
  // never coarser than the lowest zoom, whatever the lag
  return Math.max(manifest.minzoom, Math.min(targetZoom - lag, maxZoom))
}

/**
 * The tile to draw where `wanted` is: its nearest ancestor (or itself) that
 * exists and that the rules allow. Null when the tile set has nothing there.
 *
 * Walks down from the lowest zoom, so the answer depends only on the tiles
 * passed on the way: every wanted tile under the same ancestor gets that
 * ancestor, and the chosen tiles never overlap.
 */
export function resolveTile(
  manifest: TerrainManifest,
  wanted: TileIndex,
  rules: RefinementRules = LAND_RULES
): (TileIndex & { kind: TileKind }) | null {
  const at = (z: number): TileIndex => ({
    x: wanted.x >> (wanted.z - z),
    y: wanted.y >> (wanted.z - z),
    z,
  })
  let z = Math.min(wanted.z, manifest.minzoom)
  let tile = at(z)
  let kind = tileKind(manifest, tile)
  if (kind === ".") return null
  while (z < wanted.z && z < stopZoom(kind, wanted.z, manifest, rules)) {
    const child = at(z + 1)
    const childKind = tileKind(manifest, child)
    // A tile has all four children or none
    if (childKind === ".") break
    tile = child
    kind = childKind
    z++
  }
  return { ...tile, kind }
}

/**
 * Replace the tiles a camera wants (all at one zoom) with the tiles to
 * draw. Wanted tiles outside the tile set are kept as they are, marked
 * missing, so something flat is drawn there.
 */
export function selectTiles(
  manifest: TerrainManifest,
  wanted: TileIndex[],
  rules: RefinementRules = LAND_RULES
): TileIndex[] {
  const out = new Map<string, TileIndex>()
  for (const index of wanted) {
    const tile = resolveTile(manifest, index, rules)
    const { x, y, z } = tile ?? index
    out.set(`${z}/${x}/${y}`, { x, y, z })
  }
  return [...out.values()]
}

// ─── loading ─────────────────────────────────────────────────────────────────

/**
 * `pending` until the manifest request settles; then `v2` with the manifest
 * (version 2 or later: they share the index this mode is about), or `legacy`
 * for a tile set without one.
 */
export type TerrainMode =
  | { status: "pending"; manifest: null }
  | { status: "legacy"; manifest: null }
  | { status: "v2"; manifest: TerrainManifest }

const PENDING: TerrainMode = { status: "pending", manifest: null }
const LEGACY: TerrainMode = { status: "legacy", manifest: null }

/** Give up on one manifest request after this long, so a stalled one can't hold the terrain back */
const MANIFEST_TIMEOUT_MS = 4000
/** Requests for the manifest before giving up on it (network errors, timeouts, 5xx) */
const MANIFEST_ATTEMPTS = 3

export const manifestUrl = (tilesUrl: string) =>
  tilesUrl.replace(/\{z\}.*$/, "manifest.json")

/**
 * The address of a tile set's tiles: the one the map was given, or, for a
 * version 3 manifest, the manifest's own beside it.
 */
export const tileTemplate = (tilesUrl: string, manifest: TerrainManifest | null) =>
  manifest?.tiles ? tilesUrl.replace(/\{z\}.*$/, manifest.tiles) : tilesUrl

/**
 * How tiles hold heights when there is no manifest to say: by the address's
 * extension. Our own tile set's default address ends in .bin, so a manifest
 * that cannot be loaded still leaves real tiles to draw, not 404s taken for
 * open water.
 */
export const encodingOf = (tilesUrl: string): TileEncoding =>
  /\.bin$/i.test(tilesUrl) ? "hq16" : "terrarium"

/** Worth asking again: the server or the network failed, not the file */
class Transient extends Error {}

async function fetchManifestOnce(
  tilesUrl: string,
  fetcher: typeof fetch,
  timeoutMs: number
): Promise<TerrainMode> {
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), timeoutMs)
  let response: Response
  try {
    response = await fetcher(manifestUrl(tilesUrl), { signal: abort.signal })
  } catch {
    // network error or timeout
    throw new Transient()
  }
  try {
    if (response.status >= 500) throw new Transient()
    if (!response.ok) return LEGACY
    const manifest = parseManifest(await response.json())
    return manifest ? { status: "v2", manifest } : LEGACY
  } catch (error) {
    if (error instanceof Transient) throw error
    // a 404 page that isn't JSON: there is no manifest
    return LEGACY
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The tile set's mode. A missing or unusable manifest means a tile set
 * without one; a failed or stalled request is tried again before the map
 * settles for that (see encodingOf for what it then draws).
 */
export async function fetchTerrainMode(
  tilesUrl: string,
  fetcher: typeof fetch = fetch,
  timeoutMs = MANIFEST_TIMEOUT_MS,
  attempts = MANIFEST_ATTEMPTS
): Promise<TerrainMode> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fetchManifestOnce(tilesUrl, fetcher, timeoutMs)
    } catch {
      if (attempt >= attempts) return LEGACY
    }
  }
}

let mode: TerrainMode = PENDING
let started = false
const listeners = new Set<() => void>()

/** Start loading the manifest (once per page load). */
export function loadTerrainMode(tilesUrl: string) {
  if (started) return
  started = true
  void fetchTerrainMode(tilesUrl).then((result) => {
    mode = result
    listeners.forEach((listener) => listener())
  })
}

export const getTerrainMode = () => mode

export function subscribeTerrainMode(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const getServerTerrainMode = () => PENDING
