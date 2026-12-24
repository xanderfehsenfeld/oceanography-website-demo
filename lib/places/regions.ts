/**
 * Which named water a point is in: Elliott Bay, Hood Canal, Rosario Strait…
 *
 * `public/data/water-regions.bin` (built by `pnpm run regions:build`) is a
 * grid of square Web Mercator cells, about 100 m wide here, each holding at
 * most one region. So regions never overlap, and counting points by region
 * counts every point once. Where one water ends and the next begins is a
 * convention: treat a point near such a line as being in either.
 */

/** The grid covers the world in 2 ** REGION_ZOOM cells a side */
export const REGION_ZOOM = 18
const WORLD = 2 ** REGION_ZOOM

export const lngToCell = (lng: number) => ((lng + 180) / 360) * WORLD
export const latToCell = (lat: number) =>
  ((1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI) / 2) * WORLD

export const cellToLng = (col: number) => (col / WORLD) * 360 - 180
export const cellToLat = (row: number) =>
  (Math.atan(Math.sinh(Math.PI * (1 - (2 * row) / WORLD))) * 180) / Math.PI

export interface WaterRegion {
  /** OpenStreetMap's id ("r13316235"): names repeat (there are two Mud Bays) */
  id: string
  name: string
  /** The oceanographic basin of Puget Sound it is part of, if any */
  basin?: string
}

export interface RegionGridHeader {
  col0: number
  row0: number
  cols: number
  rows: number
  attribution: string
  regions: WaterRegion[]
}

export interface RegionGrid extends RegionGridHeader {
  /** Each row's runs: [value, cells] pairs of varints */
  runs: Uint8Array
  /** Where each row starts in `runs` */
  rowStart: Uint32Array
}

/**
 * The file: the header's length (little-endian uint32), the header as JSON,
 * then each row as [value, cells] varint pairs. A value is 0 for no region,
 * or a region's place in the list counted from 1.
 */
export function encodeRegions(
  header: RegionGridHeader,
  cells: Uint16Array
): Uint8Array {
  const json = new TextEncoder().encode(JSON.stringify(header))
  const bytes: number[] = [
    ...new Uint8Array(Uint32Array.of(json.length).buffer),
    ...json,
  ]
  const push = (value: number) => {
    while (value > 127) {
      bytes.push((value & 127) | 128)
      value >>= 7
    }
    bytes.push(value)
  }
  const { cols, rows } = header
  for (let r = 0; r < rows; r++) {
    const row = cells.subarray(r * cols, (r + 1) * cols)
    let start = 0
    for (let c = 1; c <= cols; c++) {
      if (c < cols && row[c] === row[start]) continue
      push(row[start])
      push(c - start)
      start = c
    }
  }
  return Uint8Array.from(bytes)
}

/** Reads the varint at `at.i` and moves `at.i` past it. */
function readVarint(bytes: Uint8Array, at: { i: number }): number {
  let value = 0
  let shift = 0
  let byte
  do {
    if (at.i >= bytes.length) throw new Error("The region file is cut short")
    byte = bytes[at.i++]
    value |= (byte & 127) << shift
    shift += 7
  } while (byte & 128)
  return value
}

export function decodeRegions(buffer: ArrayBuffer): RegionGrid {
  const length = new DataView(buffer).getUint32(0, true)
  const header = JSON.parse(
    new TextDecoder().decode(new Uint8Array(buffer, 4, length))
  ) as RegionGridHeader
  const runs = new Uint8Array(buffer, 4 + length)
  // The runs stay as they are: written out, the grid would be 20 MB
  const rowStart = new Uint32Array(header.rows)
  const at = { i: 0 }
  for (let r = 0; r < header.rows; r++) {
    rowStart[r] = at.i
    for (let c = 0; c < header.cols; ) {
      readVarint(runs, at)
      c += readVarint(runs, at)
    }
  }
  return { ...header, runs, rowStart }
}

/** Calls `visit` for every run of cells of one region; `value - 1` is its index. */
export function forEachRun(
  grid: RegionGrid,
  visit: (row: number, col: number, end: number, value: number) => void
) {
  for (let row = 0; row < grid.rows; row++) {
    const at = { i: grid.rowStart[row] }
    for (let col = 0; col < grid.cols; ) {
      const value = readVarint(grid.runs, at)
      const end = col + readVarint(grid.runs, at)
      if (value) visit(row, col, end, value)
      col = end
    }
  }
}

/**
 * How far from a region a point may be and still count as in it, in cells.
 * The ocean model's own shoreline is coarser than the map's, so drifters
 * close to the shore can be a little way onto the map's land.
 */
export const NEAR_CELLS = 5

/**
 * The region at a point, or the nearest one within `nearCells` cells (0 for
 * the point's own cell only). Null on land and in unnamed water.
 */
export function regionAt(
  grid: RegionGrid,
  lng: number,
  lat: number,
  nearCells = NEAR_CELLS
): WaterRegion | null {
  // Tracks that have ended can hold NaN
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null
  const x = lngToCell(lng) - grid.col0
  const y = latToCell(lat) - grid.row0
  const col = Math.floor(x)
  const row = Math.floor(y)

  let best = 0
  let bestDistance = Infinity
  const first = Math.max(0, row - nearCells)
  const last = Math.min(grid.rows - 1, row + nearCells)
  for (let r = first; r <= last; r++) {
    const at = { i: grid.rowStart[r] }
    for (let c = 0; c < grid.cols && c <= col + nearCells; ) {
      const value = readVarint(grid.runs, at)
      const end = c + readVarint(grid.runs, at)
      if (value && end > col - nearCells) {
        if (r === row && c <= col && col < end) return grid.regions[value - 1]
        // From the point to the middle of the run's nearest cell
        const nearest = Math.min(Math.max(col, c), end - 1)
        const distance = Math.hypot(nearest + 0.5 - x, r + 0.5 - y)
        if (distance <= nearCells && distance < bestDistance) {
          best = value
          bestDistance = distance
        }
      }
      c = end
    }
  }
  return best ? grid.regions[best - 1] : null
}

export const REGIONS_URL = "/data/water-regions.bin"

const loading = new Map<string, Promise<RegionGrid | null>>()

/** The regions, downloaded once per visit. Null when they cannot be had. */
export function loadRegions(url = REGIONS_URL): Promise<RegionGrid | null> {
  let grid = loading.get(url)
  if (!grid) {
    grid = fetch(url)
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`)
        return decodeRegions(await response.arrayBuffer())
      })
      .catch((error) => {
        console.warn(
          "No names for the waters: the regions did not load.",
          error
        )
        loading.delete(url)
        return null
      })
    loading.set(url, grid)
  }
  return grid
}
