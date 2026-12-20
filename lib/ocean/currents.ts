import { NO_DATA } from "./encoding"
import { cellCoordinate } from "./field-texture"
import { mercatorY, type OceanGrid } from "./grid"
import type { Box, CurrentsManifest } from "./types"

/**
 * Readers for the surface-current files (backend/oceanpipe/currents.py).
 *
 * A file holds whole frames; a frame is the eastward byte of every grid
 * cell, then the northward byte of every cell. Bytes are on a square-root
 * scale around 127 (zero), so slow currents keep their direction; 255 is
 * land.
 */

export const KNOTS_PER_MS = 3600 / 1852

/** Lookup table from a byte to metres per second; NO_DATA -> NaN. */
export function velocityTable({
  max,
  zero,
}: CurrentsManifest["encoding"]): Float32Array {
  const table = new Float32Array(256)
  for (let q = 0; q < 255; q++) {
    const s = (q - zero) / zero
    table[q] = s * Math.abs(s) * max
  }
  table[NO_DATA] = NaN
  return table
}

/** One frame of a file, as views (nothing is copied). */
export function frameAt(file: Uint8Array, index: number, cells: number) {
  const start = index * 2 * cells
  return {
    east: file.subarray(start, start + cells),
    north: file.subarray(start + cells, start + 2 * cells),
  }
}

export type CurrentsFrame = ReturnType<typeof frameAt>

/**
 * A frame as the particle layer's texture wants it: east and north bytes
 * side by side for each cell.
 */
export function interleave(frame: CurrentsFrame): Uint8Array {
  const { east, north } = frame
  const out = new Uint8Array(east.length * 2)
  for (let i = 0, k = 0; i < east.length; i++) {
    out[k++] = east[i]
    out[k++] = north[i]
  }
  return out
}

/** Speed at every cell (NaN on land), in the table's units. */
export function speedField(
  frame: CurrentsFrame,
  table: Float32Array,
  factor = 1
): Float32Array {
  const { east, north } = frame
  const out = new Float32Array(east.length)
  for (let i = 0; i < east.length; i++) {
    // land is NaN in the table, so it carries through
    out[i] = Math.hypot(table[east[i]], table[north[i]]) * factor
  }
  return out
}

const POINTS = [
  "N",
  "NNE",
  "NE",
  "ENE",
  "E",
  "ESE",
  "SE",
  "SSE",
  "S",
  "SSW",
  "SW",
  "WSW",
  "W",
  "WNW",
  "NW",
  "NNW",
]

/** Compass bearing (degrees clockwise from north) the water moves towards. */
export const bearingOf = (east: number, north: number) =>
  ((Math.atan2(east, north) * 180) / Math.PI + 360) % 360

/** 16-point compass name of a bearing. */
export const compassPoint = (bearing: number) =>
  POINTS[Math.round(bearing / 22.5) % 16]

export interface Arrows {
  /** number of line segments */
  length: number
  /** x, y per segment end: [lng, lat] of the start, then of the end */
  source: Float32Array
  target: Float32Array
  /** speed of the arrow each segment belongs to, in the table's units */
  speed: Float32Array
}

/**
 * Static arrows for the "reduce motion" setting: one per lattice point, a
 * shaft and two barbs each, pointing the way the water moves, longer where
 * it is faster.
 *
 * The lattice is fixed to the map (not the window) with `spacing` between
 * points, in the map's own flat coordinates (degrees of longitude; latitude
 * is stretched to match), so arrows stay put while the map is dragged.
 */
export function buildArrows(
  grid: OceanGrid,
  frame: CurrentsFrame,
  table: Float32Array,
  view: Box,
  spacing: number,
  /** speed drawn at full length (a lattice step) */
  fullSpeed: number
): Arrows {
  const toRad = Math.PI / 180
  const west = Math.max(view.west, grid.bounds.west)
  const east = Math.min(view.east, grid.bounds.east)
  // Web Mercator northing in degrees, so one unit is the same length on the
  // map in both directions
  const yOf = (lat: number) => mercatorY(lat) / toRad
  const latOf = (y: number) =>
    (2 * Math.atan(Math.exp(y * toRad)) - Math.PI / 2) / toRad
  const south = yOf(Math.max(view.south, grid.bounds.south))
  const north = yOf(Math.min(view.north, grid.bounds.north))
  const i0 = Math.ceil(west / spacing)
  const i1 = Math.floor(east / spacing)
  const j0 = Math.ceil(south / spacing)
  const j1 = Math.floor(north / spacing)
  const count = Math.max(0, i1 - i0 + 1) * Math.max(0, j1 - j0 + 1)
  const source = new Float32Array(count * 3 * 2)
  const target = new Float32Array(count * 3 * 2)
  const speed = new Float32Array(count * 3)
  let n = 0
  for (let j = j0; j <= j1; j++) {
    const lat = latOf(j * spacing)
    const row = Math.floor(cellCoordinate(grid.lat, lat))
    if (row < 0 || row >= grid.rows) continue
    for (let i = i0; i <= i1; i++) {
      const lng = i * spacing
      const col = Math.floor(cellCoordinate(grid.lon, lng))
      if (col < 0 || col >= grid.cols) continue
      const k = row * grid.cols + col
      const e = table[frame.east[k]]
      const nn = table[frame.north[k]]
      const s = Math.hypot(e, nn)
      // land (NaN) and still water get no arrow
      if (!(s > 0)) continue
      // Length grows with the square root of speed, so slow arrows still
      // show their direction: 25% to 90% of a lattice step
      const length =
        spacing * (0.25 + 0.65 * Math.sqrt(Math.min(1, s / fullSpeed)))
      const dx = (e / s) * length
      const dy = (nn / s) * length
      const x0 = lng - dx / 2
      const y0 = j * spacing - dy / 2
      const x1 = lng + dx / 2
      const y1 = j * spacing + dy / 2
      // Barbs: back from the tip, 25 degrees either side of the shaft
      const barb = 0.38
      const cos = Math.cos(25 * toRad) * barb
      const sin = Math.sin(25 * toRad) * barb
      const ends = [
        [x0, y0],
        [x1 - (dx * cos - dy * sin), y1 - (dy * cos + dx * sin)],
        [x1 - (dx * cos + dy * sin), y1 - (dy * cos - dx * sin)],
      ]
      for (const [x, y] of ends) {
        source[n * 2] = x
        source[n * 2 + 1] = latOf(y)
        target[n * 2] = x1
        target[n * 2 + 1] = latOf(y1)
        speed[n] = s
        n++
      }
    }
  }
  return {
    length: n,
    source: source.subarray(0, n * 2),
    target: target.subarray(0, n * 2),
    speed: speed.subarray(0, n),
  }
}
