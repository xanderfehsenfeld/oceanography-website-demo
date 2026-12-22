import { isLand, type LandMask } from "@/app/interactive/landMask"

/**
 * The finest grid the search uses, in cells a side of the ring's radius.
 * Larger rings are searched on coarser cells, so a search costs about the
 * same at any zoom.
 */
const MAX_CELLS_PER_RADIUS = 200

/** A drifter's position, in land mask cells (the trail index's layer units) */
export interface MaskPoint {
  id: number
  x: number
  y: number
}

/**
 * The drifters that the point (`x`, `y`) reaches through water without
 * leaving the ring of `radius` round it: those on the same side of a
 * peninsula or an island, and not those across it. All in land mask cells.
 *
 * The search starts from the point, or, if that is on land, from the drifter
 * nearest it: the nearest water could be a lake, which no drifter reaches.
 * It spreads to the four neighbours of each cell, so it does not slip
 * through the corner where two pieces of land touch. A drifter counts if it
 * lies in the water reached, or, if it is on the map's land (the model's
 * shoreline is not the map's), just beside that water.
 *
 * Null when the ring holds no water: the caller then has nothing to go by.
 */
export function reachableByWater(
  mask: LandMask,
  x: number,
  y: number,
  radius: number,
  points: MaskPoint[]
): Set<number> | null {
  const step = Math.max(1, Math.ceil(radius / MAX_CELLS_PER_RADIUS))
  const n = Math.max(1, Math.ceil(radius / step))
  const side = 2 * n + 1
  const water = new Uint8Array(side * side)
  let hasWater = false
  for (let j = 0; j < side; j++)
    for (let i = 0; i < side; i++) {
      if ((i - n) ** 2 + (j - n) ** 2 > n * n) continue
      const col = Math.floor(x + (i - n) * step)
      const row = Math.floor(y + (j - n) * step)
      if (isLand(mask, col, row)) continue
      water[j * side + i] = 1
      hasWater = true
    }
  if (!hasWater) return null

  // Where to start: the point, or the drifter nearest it, or failing both the
  // water nearest the point
  let target = { i: n, j: n }
  if (!water[n * side + n]) {
    let best = Infinity
    for (const point of points) {
      const d2 = (point.x - x) ** 2 + (point.y - y) ** 2
      if (d2 >= best) continue
      best = d2
      target = {
        i: Math.min(
          side - 1,
          Math.max(0, Math.round((point.x - x) / step) + n)
        ),
        j: Math.min(
          side - 1,
          Math.max(0, Math.round((point.y - y) / step) + n)
        ),
      }
    }
  }
  let seed = -1
  let seedDistance = Infinity
  for (let cell = 0; cell < water.length; cell++) {
    if (!water[cell]) continue
    const i = cell % side
    const d2 = (i - target.i) ** 2 + ((cell - i) / side - target.j) ** 2
    if (d2 < seedDistance) {
      seed = cell
      seedDistance = d2
    }
  }

  const reached = new Uint8Array(side * side)
  const queue = new Int32Array(side * side)
  let head = 0
  let tail = 0
  reached[seed] = 1
  queue[tail++] = seed
  while (head < tail) {
    const cell = queue[head++]
    const i = cell % side
    const j = (cell - i) / side
    for (const next of [
      i > 0 ? cell - 1 : -1,
      i < side - 1 ? cell + 1 : -1,
      j > 0 ? cell - side : -1,
      j < side - 1 ? cell + side : -1,
    ])
      if (next >= 0 && water[next] && !reached[next]) {
        reached[next] = 1
        queue[tail++] = next
      }
  }

  // How far from the water reached a drifter may be: about 150 m
  const near = Math.max(1, Math.ceil(3 / step))
  const ids = new Set<number>()
  for (const point of points) {
    const i = Math.round((point.x - x) / step) + n
    const j = Math.round((point.y - y) / step) + n
    if (i < 0 || j < 0 || i >= side || j >= side) continue
    // In water: that water must be reached. Only a drifter on the land looks
    // round it, or a narrow spit would let the other side through
    if (water[j * side + i]) {
      if (reached[j * side + i]) ids.add(point.id)
      continue
    }
    search: for (let dj = -near; dj <= near; dj++)
      for (let di = -near; di <= near; di++) {
        const ci = i + di
        const cj = j + dj
        if (ci < 0 || cj < 0 || ci >= side || cj >= side) continue
        if (reached[cj * side + ci]) {
          ids.add(point.id)
          break search
        }
      }
  }
  return ids
}
