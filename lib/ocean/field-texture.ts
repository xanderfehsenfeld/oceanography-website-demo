import { mercatorY, type OceanGrid } from "./grid"

/**
 * Lookup tables that let a shader find the grid cell under a map pixel.
 *
 * The map stretches the field's rectangle evenly in Web Mercator, but the
 * grid's spacing varies (see grid.ts). Each table has `size` knots spread
 * evenly across the rectangle and holds the continuous cell coordinate
 * there: cell `i` spans [i, i + 1), with its centre at i + 0.5. Spacing
 * changes smoothly, so interpolating between knots is accurate to a small
 * fraction of a cell.
 */
export interface IndexLookups {
  size: number
  /** west -> east */
  col: Float32Array
  /** north -> south (texture v runs down the map) */
  row: Float32Array
}

/** Continuous cell coordinate of `v` among ascending cell-centre positions. */
export function cellCoordinate(centres: ArrayLike<number>, v: number): number {
  const n = centres.length
  let lo = 0
  let hi = n - 1
  if (v <= centres[0]) {
    hi = 1
  } else if (v >= centres[hi]) {
    lo = hi - 1
  } else {
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1
      if (centres[mid] <= v) lo = mid
      else hi = mid
    }
  }
  const g = lo + 0.5 + (v - centres[lo]) / (centres[hi] - centres[lo])
  return Math.min(n, Math.max(0, g))
}

export function buildIndexLookups(grid: OceanGrid, size = 2048): IndexLookups {
  const { west, east, south, north } = grid.bounds
  const col = new Float32Array(size)
  const row = new Float32Array(size)
  const yN = mercatorY(north)
  const yS = mercatorY(south)
  const centreY = Float64Array.from(grid.lat, mercatorY)
  for (let k = 0; k < size; k++) {
    const t = k / (size - 1)
    col[k] = cellCoordinate(grid.lon, west + t * (east - west))
    row[k] = cellCoordinate(centreY, yN - t * (yN - yS))
  }
  return { size, col, row }
}

/**
 * How many cells past the model's own coast the map carries the nearest water
 * value. The model's coast is blocky and stops short of the real one; the
 * map's terrain hides whatever ends up on land. Hover and pins use the same
 * reach (nearestDataCell in grid.ts), so any water that is coloured can be
 * read.
 */
export const LAND_FILL_CELLS = 2

/** Value written to the GPU for cells without data (NaN is unreliable there). */
export const GPU_NO_DATA = -1e30

/** Copy a field for upload, replacing NaN with GPU_NO_DATA. */
export function toGpuValues(
  values: Float32Array,
  out: Float32Array = new Float32Array(values.length)
): Float32Array {
  for (let i = 0; i < values.length; i++) {
    const v = values[i]
    out[i] = v === v ? v : GPU_NO_DATA
  }
  return out
}
