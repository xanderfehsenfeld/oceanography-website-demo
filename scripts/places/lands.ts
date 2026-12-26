/** Which waters lie round a place on land: an island, or a town by the sea. */
import {
  forEachRun,
  latToCell,
  lngToCell,
  type RegionGrid,
} from "../../lib/places/regions"
import type { LngLat } from "./water"

/** A water is counted this far from an island's shore, in cells of ~100 m */
const FROM_SHORE = 15
/** A town further than this from any water is not by the sea… */
const TO_SHORE = 50
/** …and this much beyond its nearest water is what it looks out on */
const OUTLOOK = 60
/** A water with less than this share of the cells is only touched on */
const LEAST_SHARE = 0.05
/**
 * Nor is a sea this many times larger than all that is near the place, with
 * less than this share: averages over the Strait of Georgia say little about
 * Orcas Island, though it has a corner on it.
 */
const FAR_LARGER = 20
const LEAST_SHARE_OF_SEA = 0.25

const sizes = new WeakMap<Uint16Array, Uint32Array>()
/** How many cells each water has */
function sizesOf(cells: Uint16Array): Uint32Array {
  let size = sizes.get(cells)
  if (!size) {
    size = new Uint32Array(2 ** 16)
    for (const value of cells) size[value]++
    sizes.set(cells, size)
  }
  return size
}

/** The place in `grid.regions`, from 1, of the water in each cell, or 0 */
export function cellsOf(grid: RegionGrid): Uint16Array {
  const cells = new Uint16Array(grid.rows * grid.cols)
  forEachRun(grid, (row, col, end, value) =>
    cells.fill(value, row * grid.cols + col, row * grid.cols + end)
  )
  return cells
}

/** The ids of the waters round a place, the largest share first */
export function watersRound(
  grid: RegionGrid,
  cells: Uint16Array,
  /** An island's outline, or the one point of a town */
  shore: LngLat[]
): string[] {
  const { rows, cols, col0, row0, regions } = grid
  const at = ([lng, lat]: LngLat) => [
    Math.floor(lngToCell(lng) - col0),
    Math.floor(latToCell(lat) - row0),
  ]
  /** Calls `visit` for every cell with water within a distance */
  const around = (
    [x, y]: number[],
    reach: number,
    visit: (cell: number, far: number) => void
  ) => {
    for (
      let r = Math.max(0, y - reach);
      r <= Math.min(rows - 1, y + reach);
      r++
    )
      for (
        let c = Math.max(0, x - reach);
        c <= Math.min(cols - 1, x + reach);
        c++
      ) {
        const far = Math.hypot(c - x, r - y)
        if (far <= reach && cells[r * cols + c]) visit(r * cols + c, far)
      }
  }

  const found = new Set<number>()
  if (shore.length === 1) {
    let nearest = Infinity
    around(at(shore[0]), TO_SHORE, (_, far) => {
      nearest = Math.min(nearest, far)
    })
    if (nearest > TO_SHORE) return []
    around(at(shore[0]), Math.ceil(nearest) + OUTLOOK, (cell) =>
      found.add(cell)
    )
  } else {
    // Points closer together than half the reach leave no gaps
    let last: number[] | null = null
    for (const [i, point] of shore.entries()) {
      const to = at(point)
      const from = i ? at(shore[i - 1]) : to
      const steps = Math.ceil(
        Math.hypot(to[0] - from[0], to[1] - from[1]) / (FROM_SHORE / 2)
      )
      for (let k = 1; k <= Math.max(1, steps); k++) {
        const here = from.map((a, d) =>
          Math.round(a + ((to[d] - a) * k) / Math.max(1, steps))
        )
        if (
          last &&
          i < shore.length - 1 &&
          Math.hypot(here[0] - last[0], here[1] - last[1]) < FROM_SHORE / 3
        )
          continue
        last = here
        around(here, FROM_SHORE, (cell) => found.add(cell))
      }
    }
  }
  const shares = new Map<number, number>()
  for (const cell of found)
    shares.set(cells[cell], (shares.get(cells[cell]) ?? 0) + 1)
  return [...shares]
    .filter(
      ([value, n]) =>
        n >=
        found.size *
          (sizesOf(cells)[value] > FAR_LARGER * found.size
            ? LEAST_SHARE_OF_SEA
            : LEAST_SHARE)
    )
    .sort(([, a], [, b]) => b - a)
    .map(([value]) => regions[value - 1].id)
}
