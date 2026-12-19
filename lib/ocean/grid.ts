import type { Box, GridJson, RegionDefinition } from "./types"

/**
 * The LiveOcean grid is "plaid": every row has one latitude and every column
 * one longitude, with spacing that varies (finest, ~500 m, around Puget
 * Sound). That makes locating a cell two binary searches, and lets the map
 * draw the grid as a single image resampled onto Web Mercator.
 */
export interface OceanGrid {
  rows: number
  cols: number
  lat: Float64Array
  lon: Float64Array
  /** rows + 1 cell-edge latitudes (midpoints between centres) */
  latEdges: Float64Array
  /** cols + 1 cell-edge longitudes */
  lonEdges: Float64Array
  /** where the cropped grid sits in the model's full grid */
  rowStart: number
  colStart: number
  nativeShape: [number, number]
  regions: RegionDefinition[]
  bounds: Box
}

function edges(centres: Float64Array): Float64Array {
  const n = centres.length
  const out = new Float64Array(n + 1)
  for (let i = 1; i < n; i++) out[i] = (centres[i - 1] + centres[i]) / 2
  out[0] = centres[0] - (out[1] - centres[0])
  out[n] = centres[n - 1] + (centres[n - 1] - out[n - 1])
  return out
}

export function buildGrid(json: GridJson): OceanGrid {
  const lat = Float64Array.from(json.lat)
  const lon = Float64Array.from(json.lon)
  const latEdges = edges(lat)
  const lonEdges = edges(lon)
  return {
    rows: lat.length,
    cols: lon.length,
    lat,
    lon,
    latEdges,
    lonEdges,
    rowStart: json.rowStart,
    colStart: json.colStart,
    nativeShape: json.nativeShape,
    regions: json.regions,
    bounds: {
      south: latEdges[0],
      north: latEdges[lat.length],
      west: lonEdges[0],
      east: lonEdges[lon.length],
    },
  }
}

/** Index i such that edges[i] <= v < edges[i + 1], or -1 if outside. */
export function findInterval(edges: ArrayLike<number>, v: number): number {
  let lo = 0
  let hi = edges.length - 1
  if (!(v >= edges[lo] && v < edges[hi])) return -1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (edges[mid] <= v) lo = mid
    else hi = mid
  }
  return lo
}

export interface Cell {
  row: number
  col: number
}

export function locateCell(
  grid: OceanGrid,
  lat: number,
  lng: number
): Cell | null {
  const row = findInterval(grid.latEdges, lat)
  const col = findInterval(grid.lonEdges, lng)
  return row < 0 || col < 0 ? null : { row, col }
}

export const cellIndex = (grid: OceanGrid, { row, col }: Cell) =>
  row * grid.cols + col

/** Web Mercator northing (unitless); the projection Leaflet uses. */
export const mercatorY = (lat: number) =>
  Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))

const latFromMercatorY = (y: number) =>
  (360 / Math.PI) * Math.atan(Math.exp(y)) - 90

/**
 * A raster that is evenly spaced in Web Mercator, so stretching it over the
 * grid's bounds on a Leaflet map puts every pixel in the right place. Each
 * pixel takes the value of the grid cell under its centre.
 */
export interface Raster {
  width: number
  height: number
  /** grid column for each pixel column */
  colOf: Int32Array
  /** grid row for each pixel row (pixel row 0 is the north edge) */
  rowOf: Int32Array
  bounds: Box
}

/**
 * `oversample` pixels across the narrowest cell keeps small cells visible
 * without making the canvas huge (~1100 x 2600 for the cropped grid).
 */
export function buildRaster(
  grid: OceanGrid,
  { oversample = 1.5, maxSize = 4096 } = {}
): Raster {
  const { west, east, south, north } = grid.bounds
  let minDx = Infinity
  for (let i = 0; i < grid.cols; i++) {
    minDx = Math.min(minDx, grid.lonEdges[i + 1] - grid.lonEdges[i])
  }
  const yS = mercatorY(south)
  const yN = mercatorY(north)
  let minDy = Infinity
  for (let i = 0; i < grid.rows; i++) {
    minDy = Math.min(
      minDy,
      mercatorY(grid.latEdges[i + 1]) - mercatorY(grid.latEdges[i])
    )
  }
  const width = Math.min(
    maxSize,
    Math.ceil((oversample * (east - west)) / minDx)
  )
  const height = Math.min(maxSize, Math.ceil((oversample * (yN - yS)) / minDy))

  const colOf = new Int32Array(width)
  for (let x = 0; x < width; x++) {
    const lng = west + ((x + 0.5) / width) * (east - west)
    colOf[x] = Math.max(0, findInterval(grid.lonEdges, lng))
  }
  const rowOf = new Int32Array(height)
  for (let y = 0; y < height; y++) {
    const lat = latFromMercatorY(yN - ((y + 0.5) / height) * (yN - yS))
    rowOf[y] = Math.max(0, findInterval(grid.latEdges, lat))
  }
  return { width, height, colOf, rowOf, bounds: grid.bounds }
}

/** Cells whose centres fall inside a box (for "fit colours to view"). */
export function cellsInBox(grid: OceanGrid, box: Box) {
  const r0 = Math.max(
    0,
    findInterval(grid.latEdges, Math.max(box.south, grid.bounds.south))
  )
  const r1 = findInterval(
    grid.latEdges,
    Math.min(box.north, grid.bounds.north - 1e-9)
  )
  const c0 = Math.max(
    0,
    findInterval(grid.lonEdges, Math.max(box.west, grid.bounds.west))
  )
  const c1 = findInterval(
    grid.lonEdges,
    Math.min(box.east, grid.bounds.east - 1e-9)
  )
  return {
    r0,
    r1: r1 < 0 ? grid.rows - 1 : r1,
    c0,
    c1: c1 < 0 ? grid.cols - 1 : c1,
  }
}

export function formatLatLng(lat: number, lng: number) {
  const ns = lat >= 0 ? "N" : "S"
  const ew = lng >= 0 ? "E" : "W"
  return `${Math.abs(lat).toFixed(3)}°${ns}, ${Math.abs(lng).toFixed(3)}°${ew}`
}
