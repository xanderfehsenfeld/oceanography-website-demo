import { cellValue } from "./forecast"
import { locateCell, mercatorY, type OceanGrid } from "./grid"
import type { Encoding } from "./types"

/**
 * A cross-section along a line that a reader draws on the forecast map.
 *
 * LiveOcean publishes the forecast at a dozen depths and at the sea floor
 * (backend/oceanpipe/forecast.py). Here they are read along the line and
 * joined up: between two of those depths a value lies on the straight line
 * from one to the other. The arrays are laid out as those of the 2013-2024
 * sections (sections.ts), so the same plot draws them.
 */

/** A corner of the line, latitude first as in the page's address */
export type LinePoint = [lat: number, lng: number]

export interface DrawnSection {
  /** one of each per station, from the start of the line to its end */
  km: Float64Array
  lat: Float64Array
  lon: Float64Array
  /** depth of the model's sea floor, m; 0 on land */
  seabed: Float32Array
  /** m, stations x SECTION_LAYERS, the first of each station on the floor */
  depths: Float32Array
  /** the published depths that are above the deepest point, "bottom" last */
  levels: string[]
  /** the station with the deepest water */
  deepest: number
  /** the four cells round each station, and how much each counts there */
  cells: Int32Array
  weights: Float32Array
}

/** Depths a value is worked out at, closer together near the surface */
export const SECTION_LAYERS = 30
const MIN_STATIONS = 60
const MAX_STATIONS = 240
/** The model's cells are 500 m wide at the finest, 200 m in the nested one */
const KM_PER_STATION = 0.2
const KM_PER_DEG_LAT = 110.54
const KM_PER_DEG_LON = 111.32
/** A line shorter than this is a slip of the hand */
const MIN_KM = 0.5

/** How far along the line each corner is, km, on a local flat map */
export function kmAlong(points: LinePoint[]): number[] {
  const middle = points.reduce((sum, [lat]) => sum + lat, 0) / points.length
  const kx = KM_PER_DEG_LON * Math.cos((middle * Math.PI) / 180)
  let km = 0
  return points.map(([lat, lng], i) => {
    if (i > 0) {
      const [lat0, lng0] = points[i - 1]
      km += Math.hypot((lng - lng0) * kx, (lat - lat0) * KM_PER_DEG_LAT)
    }
    return km
  })
}

/** Where a coordinate lies between the centres of a grid's rows or columns */
function between(centres: Float64Array, v: number): [number, number, number] {
  const last = centres.length - 1
  if (v <= centres[0]) return [0, 0, 0]
  if (v >= centres[last]) return [last, last, 0]
  let lo = 0
  let hi = last
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (centres[mid] <= v) lo = mid
    else hi = mid
  }
  return [lo, hi, (v - centres[lo]) / (centres[hi] - centres[lo])]
}

/**
 * The stations along a line, and the sea floor under them. Null when the
 * line is a point or crosses none of the model's water.
 */
export function layOutSection(
  grid: OceanGrid,
  depth: Float32Array,
  levels: string[],
  points: LinePoint[]
): DrawnSection | null {
  if (points.length < 2) return null
  const corners = kmAlong(points)
  const length = corners[corners.length - 1]
  if (length < MIN_KM) return null
  const stations = Math.min(
    MAX_STATIONS,
    Math.max(MIN_STATIONS, Math.ceil(length / KM_PER_STATION) + 1)
  )
  const km = new Float64Array(stations)
  const lat = new Float64Array(stations)
  const lon = new Float64Array(stations)
  const seabed = new Float32Array(stations)
  const cells = new Int32Array(stations * 4)
  const weights = new Float32Array(stations * 4)
  let corner = 0
  let deepest = 0
  for (let s = 0; s < stations; s++) {
    km[s] = (length * s) / (stations - 1)
    while (corner < points.length - 2 && km[s] > corners[corner + 1]) corner++
    const [a, b] = [points[corner], points[corner + 1]]
    const t = Math.min(
      1,
      (km[s] - corners[corner]) / (corners[corner + 1] - corners[corner] || 1)
    )
    lat[s] = a[0] + (b[0] - a[0]) * t
    lon[s] = a[1] + (b[1] - a[1]) * t

    const [r0, r1, fr] = between(grid.lat, lat[s])
    const [c0, c1, fc] = between(grid.lon, lon[s])
    const round = [
      [r0, c0, (1 - fr) * (1 - fc)],
      [r0, c1, (1 - fr) * fc],
      [r1, c0, fr * (1 - fc)],
      [r1, c1, fr * fc],
    ]
    let sum = 0
    let total = 0
    round.forEach(([row, col, weight], i) => {
      const cell = row * grid.cols + col
      cells[s * 4 + i] = cell
      weights[s * 4 + i] = weight
      if (weight > 0 && depth[cell] === depth[cell]) {
        sum += depth[cell] * weight
        total += weight
      }
    })
    // Land where the cell under the station is, whatever is beside it
    const here = locateCell(grid, lat[s], lon[s])
    const isWater =
      here !== null && !Number.isNaN(depth[here.row * grid.cols + here.col])
    seabed[s] = isWater && total > 0 ? sum / total : 0
    if (seabed[s] > seabed[deepest]) deepest = s
  }
  if (seabed[deepest] === 0) return null

  const depths = new Float32Array(stations * SECTION_LAYERS)
  for (let s = 0; s < stations; s++)
    for (let k = 0; k < SECTION_LAYERS; k++)
      depths[s * SECTION_LAYERS + k] =
        seabed[s] * (1 - k / (SECTION_LAYERS - 1)) ** 2

  return {
    km,
    lat,
    lon,
    seabed,
    depths,
    levels: levels.filter(
      (l) => l === "surface" || l === "bottom" || Number(l) < seabed[deepest]
    ),
    deepest,
    cells,
    weights,
  }
}

/** A frame at a station: the mean of the cells round it that have a value */
function atStation(
  section: DrawnSection,
  frame: Uint8Array,
  encoding: Encoding,
  station: number
): number {
  let sum = 0
  let total = 0
  for (let i = station * 4; i < station * 4 + 4; i++) {
    const weight = section.weights[i]
    if (weight === 0) continue
    const v = cellValue(frame, encoding, section.cells[i])
    if (v !== v) continue
    sum += v * weight
    total += weight
  }
  return total > 0 ? sum / total : NaN
}

/**
 * One time step along the section: a value for each of its `depths`, from
 * the frames of its `levels`, in that order.
 */
export function sampleSection(
  section: DrawnSection,
  frames: Uint8Array[],
  encoding: Encoding
): Float32Array {
  const stations = section.km.length
  const out = new Float32Array(stations * SECTION_LAYERS)
  const known: number[] = []
  for (let s = 0; s < stations; s++) {
    const floor = section.seabed[s]
    if (floor === 0) continue
    // The depths that have a value here, going down
    const at: number[] = []
    const values: number[] = []
    section.levels.forEach((level, i) => {
      const isBottom = level === "bottom"
      const depth = level === "surface" ? 0 : isBottom ? floor : Number(level)
      if (!isBottom && depth >= floor) return
      const v = atStation(section, frames[i], encoding, s)
      if (v !== v) return
      at.push(depth)
      values.push(v)
    })
    if (at.length === 0) continue
    known.push(s)
    // Layers go up from the floor, so the published depths are gone through
    // from the last
    let i = at.length - 1
    for (let k = 0; k < SECTION_LAYERS; k++) {
      const depth = section.depths[s * SECTION_LAYERS + k]
      while (i > 0 && at[i] > depth) i--
      const below = Math.min(at.length - 1, i + 1)
      const t =
        below === i || depth <= at[i]
          ? 0
          : (depth - at[i]) / (at[below] - at[i])
      out[s * SECTION_LAYERS + k] = values[i] + (values[below] - values[i]) * t
    }
  }
  // On land the section has no height, but the colours next to it are
  // blended towards it: those of the nearest water, so that nothing shows
  let next = 0
  for (let s = 0; s < stations && known.length; s++) {
    while (
      next < known.length - 1 &&
      Math.abs(known[next + 1] - s) <= Math.abs(known[next] - s)
    )
      next++
    const from = known[next]
    if (from !== s)
      out.copyWithin(
        s * SECTION_LAYERS,
        from * SECTION_LAYERS,
        (from + 1) * SECTION_LAYERS
      )
  }
  return out
}

/** The 2nd to 98th percentile of the water in some time steps of a section */
export function sectionRange(
  section: DrawnSection,
  steps: Float32Array[]
): [number, number] | null {
  const values: number[] = []
  for (const step of steps)
    for (let i = 0; i < step.length; i++)
      if (section.seabed[Math.floor(i / SECTION_LAYERS)] > 0)
        values.push(step[i])
  if (values.length === 0) return null
  const sorted = Float32Array.from(values).sort()
  const at = (p: number) => sorted[Math.round(p * (sorted.length - 1))]
  const [lo, hi] = [at(0.02), at(0.98)]
  return hi > lo ? [lo, hi] : [lo, lo + 1e-3]
}

/** From -180 up to 180 */
const wrapped = (degrees: number) =>
  ((((degrees + 180) % 360) + 360) % 360) - 180

/**
 * The bearing of a camera that sees a line from its side, its first point on
 * the left.
 */
export function bearingFacing(points: LinePoint[]): number {
  const [[lat0, lng0], [lat1, lng1]] = [points[0], points[points.length - 1]]
  const east = ((lng1 - lng0) * Math.PI) / 180
  const north = mercatorY(lat1) - mercatorY(lat0)
  return wrapped((Math.atan2(east, north) * 180) / Math.PI - 90)
}

/**
 * The line from the end that is on the left while north is still away from
 * the viewer, so that facing it never turns the map upside down.
 */
export function leftToRight(points: LinePoint[]): LinePoint[] {
  return Math.abs(bearingFacing(points)) > 90 ? [...points].reverse() : points
}
