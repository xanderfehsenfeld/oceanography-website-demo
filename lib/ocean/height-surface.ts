import { cellCoordinate } from "./field-texture"
import { findInterval, type OceanGrid } from "./grid"
import type { Box } from "./types"

/**
 * A field as a surface in three dimensions: its value is its height. Used
 * for the sea level, which is drawn as a sheet of water that rises and falls
 * (components/map/deck/height-layer.ts).
 *
 * The surface has a vertex at every second cell of the grid, and heights
 * averaged over the cells around it. The frames hold a byte per value, so
 * the sea level comes in steps of 3 cm: drawn thousands of times too tall
 * and lit from the side, those steps would show as terraces. The averaging
 * also carries the water a few cells inland, past the model's own blocky
 * coast, where the map cuts it off at the real one.
 */

/**
 * How tall a metre is drawn, in pixels at the middle of the map. Fixed on
 * the screen rather than on the ground: a tide of 4 m is as visible over the
 * whole coast as in one inlet.
 */
const PX_PER_METRE = 20
/** The latitude the scale is reckoned at, so that panning does not change it */
const SCALE_LAT = 47.5
const EARTH_M = 40_075_017

/** How many times taller than life heights are drawn at a (deck.gl) zoom */
export const exaggerationAt = (zoom: number) =>
  (PX_PER_METRE * EARTH_M * Math.cos((SCALE_LAT * Math.PI) / 180)) /
  (512 * 2 ** zoom)

/** Cells from one vertex to the next */
const STRIDE = 2
/** Cells averaged either way, twice over */
const RADIUS = 2
/** Height of a vertex with no water near it */
export const NO_HEIGHT = Math.fround(-1e30)

export interface SurfaceMesh {
  rows: number
  cols: number
  /** longitude, latitude, 0 */
  positions: Float32Array
  /** each vertex's column and row in the heights */
  cells: Float32Array
  /** metres from the vertex before to the one after, eastward and northward */
  spans: Float32Array
  indices: Uint32Array
}

export interface HeightSurface {
  mesh: SurfaceMesh
  /** rows x cols of the mesh, south to north, in the field's units */
  heights: Float32Array
  highest: number
}

/** Weights of the cells around one: an average of averages falls off evenly */
const KERNEL = Array.from(
  { length: 4 * RADIUS + 1 },
  (_, i) => 2 * RADIUS + 1 - Math.abs(i - 2 * RADIUS)
)

/**
 * Weighted sums of the cells around each vertex. Row by row and only for the
 * vertices, as this runs for every hour that plays.
 */
function sumAround(a: Float32Array, rows: number, cols: number) {
  const reach = 2 * RADIUS
  const outCols = Math.ceil(cols / STRIDE)
  const out = new Float32Array(Math.ceil(rows / STRIDE) * outCols)
  const line = new Float32Array(cols)
  for (let r = 0, i = 0; r < rows; r += STRIDE) {
    line.fill(0)
    for (let k = -reach; k <= reach; k++) {
      if (r + k < 0 || r + k >= rows) continue
      const weight = KERNEL[k + reach]
      const start = (r + k) * cols
      for (let c = 0; c < cols; c++) line[c] += a[start + c] * weight
    }
    for (let c = 0; c < cols; c += STRIDE, i++) {
      let sum = 0
      const last = Math.min(reach, cols - 1 - c)
      for (let k = Math.max(-reach, -c); k <= last; k++)
        sum += line[c + k] * KERNEL[k + reach]
      out[i] = sum
    }
  }
  return out
}

const M_PER_DEGREE = 111_195

function buildMesh(grid: OceanGrid, isWet: (vertex: number) => boolean) {
  const rows = Math.ceil(grid.rows / STRIDE)
  const cols = Math.ceil(grid.cols / STRIDE)
  const positions = new Float32Array(rows * cols * 3)
  const cells = new Float32Array(rows * cols * 2)
  const spans = new Float32Array(rows * cols * 2)
  const span = (centres: Float64Array, i: number, n: number) =>
    centres[Math.min(n - 1, i + 1) * STRIDE] -
    centres[Math.max(0, i - 1) * STRIDE]
  const indices: number[] = []
  for (let r = 0; r < rows; r++) {
    const lat = grid.lat[r * STRIDE]
    const eastward = M_PER_DEGREE * Math.cos((lat * Math.PI) / 180)
    for (let c = 0; c < cols; c++) {
      const i = r * cols + c
      positions[i * 3] = grid.lon[c * STRIDE]
      positions[i * 3 + 1] = lat
      cells[i * 2] = c
      cells[i * 2 + 1] = r
      spans[i * 2] = span(grid.lon, c, cols) * eastward
      spans[i * 2 + 1] = span(grid.lat, r, rows) * M_PER_DEGREE
      if (r + 1 === rows || c + 1 === cols) continue
      const [e, n, ne] = [i + 1, i + cols, i + cols + 1]
      if (!isWet(e) || !isWet(n)) continue
      if (isWet(i)) indices.push(i, e, n)
      if (isWet(ne)) indices.push(e, ne, n)
    }
  }
  return {
    rows,
    cols,
    positions,
    cells,
    spans,
    indices: Uint32Array.from(indices),
  }
}

/** The mesh of a grid and the summed weights of the water round its vertices */
const shapes = new WeakMap<
  OceanGrid,
  { mesh: SurfaceMesh; weights: Float32Array }
>()
const surfaces = new WeakMap<Float32Array, HeightSurface>()

/**
 * The surface of one time step. Kept as long as its values are, so asking
 * again is free. The land is taken to be the same in every step of a grid.
 */
export function heightSurface(
  grid: OceanGrid,
  values: Float32Array
): HeightSurface {
  const known = surfaces.get(values)
  if (known) return known
  const { rows, cols } = grid

  const water = new Float32Array(values.length)
  let shape = shapes.get(grid)
  if (!shape) {
    for (let i = 0; i < values.length; i++)
      water[i] = values[i] === values[i] ? 1 : 0
    const weights = sumAround(water, rows, cols)
    shape = { mesh: buildMesh(grid, (i) => weights[i] > 0.5), weights }
    shapes.set(grid, shape)
  }
  const { mesh, weights } = shape

  for (let i = 0; i < values.length; i++)
    water[i] = values[i] === values[i] ? values[i] : 0
  const heights = sumAround(water, rows, cols)
  let highest = NO_HEIGHT
  for (let i = 0; i < heights.length; i++) {
    heights[i] = weights[i] > 0.5 ? heights[i] / weights[i] : NO_HEIGHT
    if (heights[i] > highest) highest = heights[i]
  }
  const surface = { mesh, heights, highest }
  surfaces.set(values, surface)
  return surface
}

const parts = new WeakMap<Float32Array, Float32Array>()

/**
 * How much of the surface to show at each vertex, 0 to 1, from how much of
 * each cell: that of the water round it. Kept as long as `within` is.
 */
export function shownOnSurface(
  grid: OceanGrid,
  values: Float32Array,
  within: Float32Array
): Float32Array {
  const known = parts.get(within)
  if (known) return known
  heightSurface(grid, values)
  const { weights } = shapes.get(grid)!
  const shown = sumAround(
    within.map((part, i) => (values[i] === values[i] ? part : 0)),
    grid.rows,
    grid.cols
  )
  for (let i = 0; i < shown.length; i++)
    shown[i] = weights[i] > 0.5 ? shown[i] / weights[i] : 0
  parts.set(within, shown)
  return shown
}

/** The surface's height at a place, in the field's units; NaN where there is none */
export function heightAt(
  grid: OceanGrid,
  { mesh, heights }: HeightSurface,
  lng: number,
  lat: number
): number {
  const row = findInterval(grid.latEdges, lat)
  const col = findInterval(grid.lonEdges, lng)
  if (row < 0 || col < 0) return NaN
  const r = Math.min(mesh.rows - 1, Math.round(row / STRIDE))
  const c = Math.min(mesh.cols - 1, Math.round(col / STRIDE))
  const h = heights[r * mesh.cols + c]
  return h === NO_HEIGHT ? NaN : h
}

// ─── the walls under its edge ────────────────────────────────────────────────

/** A straight line this long is a seam, in 1/4096 of a tile */
const SEAM_UNITS = 64

/** [longitude, latitude] corners, the first again at the end */
export type Ring = [number, number][]

export interface WallMesh {
  /** longitude, latitude, and 1 at the top or 0 at the foot */
  positions: Float32Array
  /** where among the surface's vertices: column and row, in fractions */
  cells: Float32Array
  /** the way the wall faces (or the opposite), eastward and northward */
  sides: Float32Array
  indices: Uint32Array
}

/**
 * Upright walls along `rings`, from the ground to the surface. Only where
 * the surface is: elsewhere there is nothing to stand under.
 *
 * Map tiles cut the water at their edges, or a little past them, and close
 * its outline there. Those cuts are not shores: with the tile's box as
 * `within`, nothing along or outside its edges gets a wall. Nor do long
 * lines due north or east: OpenStreetMap's ocean comes in square pieces,
 * and those are the seams between them.
 */
export function wallMesh(
  rings: Ring[],
  grid: OceanGrid,
  { mesh, heights }: HeightSurface,
  within?: Box
): WallMesh {
  const { west, east, south, north } = grid.bounds
  const positions: number[] = []
  const cells: number[] = []
  const sides: number[] = []
  const indices: number[] = []

  /** Column and row of a corner; null away from the surface */
  const cellOf = ([lng, lat]: [number, number]): [number, number] | null => {
    if (lng < west || lng > east || lat < south || lat > north) return null
    const place = (centres: Float64Array, v: number, n: number) =>
      Math.min(n - 1, Math.max(0, (cellCoordinate(centres, v) - 0.5) / STRIDE))
    const c = place(grid.lon, lng, mesh.cols)
    const r = place(grid.lat, lat, mesh.rows)
    const [c0, r0] = [Math.floor(c), Math.floor(r)]
    for (const row of [r0, Math.min(mesh.rows - 1, r0 + 1)])
      for (const col of [c0, Math.min(mesh.cols - 1, c0 + 1)])
        if (heights[row * mesh.cols + col] !== NO_HEIGHT) return [c, r]
    return null
  }

  // A tile's coordinates are whole numbers of 1/4096 of its width
  const unit = within ? (within.east - within.west) / 4096 : 0
  const isCut = (a: [number, number], b: [number, number]) => {
    if (!within) return false
    const [dx, dy] = [Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])]
    return (
      Math.max(a[0], b[0]) <= within.west + unit / 2 ||
      Math.min(a[0], b[0]) >= within.east - unit / 2 ||
      Math.max(a[1], b[1]) <= within.south + unit / 2 ||
      Math.min(a[1], b[1]) >= within.north - unit / 2 ||
      (Math.min(dx, dy) < unit / 2 && Math.max(dx, dy) > SEAM_UNITS * unit)
    )
  }

  for (const ring of rings) {
    let from = ring.length ? cellOf(ring[0]) : null
    for (let i = 1; i < ring.length; i++) {
      const to = cellOf(ring[i])
      const [a, b] = [ring[i - 1], ring[i]]
      if (from && to && !isCut(a, b)) {
        const eastward =
          (b[0] - a[0]) * Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180)
        const northward = b[1] - a[1]
        const length = Math.hypot(eastward, northward)
        if (length > 0) {
          const first = positions.length / 3
          for (const [[lng, lat], cell] of [
            [a, from],
            [b, to],
          ] as const)
            for (const top of [0, 1]) {
              positions.push(lng, lat, top)
              cells.push(...cell)
              sides.push(northward / length, -eastward / length)
            }
          indices.push(first, first + 2, first + 1)
          indices.push(first + 1, first + 2, first + 3)
        }
      }
      from = to
    }
  }
  return {
    positions: Float32Array.from(positions),
    cells: Float32Array.from(cells),
    sides: Float32Array.from(sides),
    indices: Uint32Array.from(indices),
  }
}

const rims = new WeakMap<SurfaceMesh, WallMesh>()

/** The walls round the outside of the model, where its sea ends */
export function rimOf(grid: OceanGrid, surface: HeightSurface): WallMesh {
  const { mesh } = surface
  let rim = rims.get(mesh)
  if (!rim) {
    const at = (r: number, c: number): [number, number] => [
      grid.lon[c * STRIDE],
      grid.lat[r * STRIDE],
    ]
    const [lastRow, lastCol] = [mesh.rows - 1, mesh.cols - 1]
    const ring: Ring = []
    for (let c = 0; c < lastCol; c++) ring.push(at(0, c))
    for (let r = 0; r < lastRow; r++) ring.push(at(r, lastCol))
    for (let c = lastCol; c > 0; c--) ring.push(at(lastRow, c))
    for (let r = lastRow; r >= 0; r--) ring.push(at(r, 0))
    rims.set(mesh, (rim = wallMesh([ring], grid, surface)))
  }
  return rim
}
