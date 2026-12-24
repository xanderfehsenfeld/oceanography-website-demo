import type { OceanGrid } from "@/lib/ocean/grid"
import { regionAt } from "@/lib/places/regions"

import { boundsRound, KM_PER_DEGREE, type Circle, type Scene } from "./scenes"
import type { OceanWaters } from "./waters"

/** How far round its waters a scene's data is shown: a share of their size… */
const REACH = 0.25
/** …but at least and at most this, km */
const LEAST_KM = 3
const MOST_KM = 15
/** A river's plume goes further than the bay it is asked about */
const PLUME_KM = 8
/** Cells of land that take the weight of the water beside them: the field is
 * drawn up to the map's shore, which is not the model's */
const SHORE_CELLS = 2

export const reachKm = ({ layer }: Scene, { km }: Circle) =>
  Math.min(
    MOST_KM,
    Math.max(layer === "plumes" ? PLUME_KM : LEAST_KM, km * REACH)
  )

/**
 * How much of a field to show in each of its cells, 0 to 1: all of it in some
 * waters, and less and less of it in what they open into. Measured through
 * the water, so that a bay on the other side of a peninsula is not near.
 */
export function weightsRound(
  grid: OceanGrid,
  /** NaN on land */
  values: Float32Array,
  waters: OceanWaters,
  ids: readonly string[],
  circle: Circle,
  reach: number
): Float32Array {
  const { rows, cols, lat, lon } = grid
  const wanted = new Set(ids)
  const { west, south, east, north } = boundsRound(circle)
  const km = new Float32Array(rows * cols).fill(Infinity)
  const near: number[] = []
  let queue: number[] = []
  for (let r = 0; r < rows; r++) {
    if (lat[r] < south || lat[r] > north) continue
    for (let c = 0; c < cols; c++) {
      if (lon[c] < west || lon[c] > east) continue
      const at = r * cols + c
      if (Number.isNaN(values[at])) continue
      near.push(at)
      const region = regionAt(waters.grid, lon[c], lat[r])
      if (region && wanted.has(region.id)) queue.push(at)
    }
  }
  // Waters too small for the grid: what is round them
  if (!queue.length) queue = near
  for (const at of queue) km[at] = 0
  // Only these are looked at again: the grid has a million cells
  const reached = [...queue]

  while (queue.length) {
    const next: number[] = []
    for (const at of queue) {
      const r = Math.floor(at / cols)
      const c = at % cols
      const kmPerLng = KM_PER_DEGREE * Math.cos((lat[r] * Math.PI) / 180)
      for (let y = Math.max(0, r - 1); y <= Math.min(rows - 1, r + 1); y++)
        for (let x = Math.max(0, c - 1); x <= Math.min(cols - 1, c + 1); x++) {
          const to = y * cols + x
          if (Number.isNaN(values[to])) continue
          const far =
            km[at] +
            Math.hypot(
              (lon[x] - lon[c]) * kmPerLng,
              (lat[y] - lat[r]) * KM_PER_DEGREE
            )
          if (far < reach && far < km[to]) {
            if (km[to] === Infinity) reached.push(to)
            km[to] = far
            next.push(to)
          }
        }
    }
    queue = next
  }

  // All of it for the first half of the way, then fading out
  const weights = new Float32Array(rows * cols)
  let edge = reached
  for (const at of reached) weights[at] = Math.min(1, 2 - (2 * km[at]) / reach)
  for (let step = 0; step < SHORE_CELLS; step++) {
    const grown = new Map<number, number>()
    for (const at of edge) {
      const r = Math.floor(at / cols)
      const c = at % cols
      for (let y = Math.max(0, r - 1); y <= Math.min(rows - 1, r + 1); y++)
        for (let x = Math.max(0, c - 1); x <= Math.min(cols - 1, c + 1); x++) {
          const to = y * cols + x
          if (Number.isNaN(values[to]) && !weights[to])
            grown.set(to, Math.max(grown.get(to) ?? 0, weights[at]))
        }
    }
    for (const [at, weight] of grown) weights[at] = weight
    edge = [...grown.keys()]
  }
  return weights
}
