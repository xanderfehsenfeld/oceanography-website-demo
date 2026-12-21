import {
  cellToLat,
  cellToLng,
  isLand,
  LandMask,
  latToCell,
  lngToCell,
} from "./landMask"

/**
 * Keeps interpolated drifter paths in the water. The forecast has a point an
 * hour, and a drifter can go round a headland in less, so a curve through its
 * points can cut across the land between them. Each step that does is replaced
 * by a short way round, the method of the R package pathroutr
 * (https://github.com/jmlondon/pathroutr), here on a grid (A*) and not a
 * visibility graph, so that it is quick enough for the browser.
 *
 * Land is expensive, not forbidden: the model's coastline is coarser than the
 * map's and its positions are rounded to about 100 m, so some points are on
 * the map's land and have to be reached all the same.
 */

/** A detour in the water may be this many times as long as the land it avoids */
const LAND_COST = 30

/**
 * How much the search prefers cells near the goal. 1 finds the very cheapest
 * way; 2 takes half the time, and the ways it finds are hardly any worse.
 */
const GREED = 2

/**
 * A step is not made longer than this by going round, metres: 3.5 m/s for an
 * hour, about as fast as the tide runs in the narrowest passes.
 */
const MAX_ROUTE_METERS = 12_600

const EARTH_METERS = 40_075_016.686
const WORLD_CELLS = lngToCell(180)

/** Cells looked at around a step's ends, for going round: at most this many */
const MAX_WINDOW_CELLS = 1 << 18

/** Points `[x, y, x, y, …]`, in cells of the land mask */
type Line = number[]

/** Length of a -> b, cells, with the part on land counted LAND_COST times */
function lineCost(
  mask: LandMask,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const length = Math.hypot(bx - ax, by - ay)
  // Two samples a cell, in the middle of equal parts of the line
  const n = Math.max(1, Math.ceil(length * 2))
  let onLand = 0
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n
    if (
      isLand(
        mask,
        Math.floor(ax + (bx - ax) * t),
        Math.floor(ay + (by - ay) * t)
      )
    )
      onLand++
  }
  return length * (1 + ((LAND_COST - 1) * onLand) / n)
}

const pathCost = (mask: LandMask, line: Line) => {
  let cost = 0
  for (let i = 2; i < line.length; i += 2)
    cost += lineCost(mask, line[i - 2], line[i - 1], line[i], line[i + 1])
  return cost
}

const pathLength = (line: Line) => {
  let length = 0
  for (let i = 2; i < line.length; i += 2)
    length += Math.hypot(line[i] - line[i - 2], line[i + 1] - line[i - 1])
  return length
}

/** A binary heap of cells, cheapest first; reused for every search */
class Heap {
  private keys: number[] = []
  private cells: number[] = []

  get size() {
    return this.cells.length
  }

  clear() {
    this.keys.length = 0
    this.cells.length = 0
  }

  push(key: number, cell: number) {
    const { keys, cells } = this
    let i = cells.length
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (keys[parent] <= key) break
      keys[i] = keys[parent]
      cells[i] = cells[parent]
      i = parent
    }
    keys[i] = key
    cells[i] = cell
  }

  pop(): number {
    const { keys, cells } = this
    const top = cells[0]
    const key = keys.pop()!
    const cell = cells.pop()!
    const n = cells.length
    if (n === 0) return top
    let i = 0
    for (;;) {
      let child = 2 * i + 1
      if (child >= n) break
      if (child + 1 < n && keys[child + 1] < keys[child]) child++
      if (keys[child] >= key) break
      keys[i] = keys[child]
      cells[i] = cells[child]
      i = child
    }
    keys[i] = key
    cells[i] = cell
    return top
  }
}

// The four sides, then the four corners
const NEIGHBOUR_COLS = [1, -1, 0, 0, 1, 1, -1, -1]
const NEIGHBOUR_ROWS = [0, 0, 1, -1, 1, -1, 1, -1]

/** Finds ways round the land of one mask */
export class LandRouter {
  private heap = new Heap()
  // One entry per cell of the search's window; `seen`, `done` and `known` say
  // which are of this search, so nothing has to be cleared between searches
  private cost = new Float64Array(MAX_WINDOW_CELLS)
  private from = new Int32Array(MAX_WINDOW_CELLS)
  private seen = new Uint32Array(MAX_WINDOW_CELLS)
  private done = new Uint32Array(MAX_WINDOW_CELLS)
  private weight = new Uint8Array(MAX_WINDOW_CELLS)
  private known = new Uint32Array(MAX_WINDOW_CELLS)
  private search = 0

  constructor(private mask: LandMask) {}

  /**
   * A cheap way over the grid (see GREED) from a to b, or null when there is none
   * for less than `maxCost` that is no longer than `maxLength` as well.
   */
  private route(
    ax: number,
    ay: number,
    bx: number,
    by: number,
    maxCost: number,
    maxLength: number
  ): Line | null {
    const { mask, heap, cost, from, seen, done, known, weight } = this
    const c0 = Math.floor(ax)
    const r0 = Math.floor(ay)
    const c1 = Math.floor(bx)
    const r1 = Math.floor(by)
    const across = Math.abs(c1 - c0) + 1
    const down = Math.abs(r1 - r0) + 1

    // A way of length L stays within (L - straight) / 2 of the ends' box
    const straight = Math.hypot(bx - ax, by - ay)
    let margin = Math.ceil((Math.min(maxCost, maxLength) - straight) / 2) + 1
    if (margin < 1) return null
    while ((across + 2 * margin) * (down + 2 * margin) > MAX_WINDOW_CELLS) {
      margin = Math.floor(margin * 0.9)
      if (margin < 1) return null
    }
    const left = Math.min(c0, c1) - margin
    const top = Math.min(r0, r1) - margin
    const cols = across + 2 * margin
    const rows = down + 2 * margin

    const search = ++this.search
    const goalCol = c1 - left
    const goalRow = r1 - top
    const start = (r0 - top) * cols + c0 - left
    const goal = goalRow * cols + goalCol
    // What a cell costs to cross, looked up in the mask once per search
    const weightOf = (cell: number, c: number, r: number) => {
      if (known[cell] !== search) {
        known[cell] = search
        weight[cell] = isLand(mask, left + c, top + r) ? LAND_COST : 1
      }
      return weight[cell]
    }

    heap.clear()
    cost[start] = 0
    from[start] = -1
    seen[start] = search
    heap.push(0, start)

    while (heap.size) {
      const cell = heap.pop()
      if (cell === goal) break
      if (done[cell] === search) continue
      done[cell] = search
      const c = cell % cols
      const r = (cell - c) / cols
      const here = weightOf(cell, c, r)
      for (let k = 0; k < 8; k++) {
        const dc = NEIGHBOUR_COLS[k]
        const dr = NEIGHBOUR_ROWS[k]
        const nc = c + dc
        const nr = r + dr
        if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue
        const next = nr * cols + nc
        if (done[next] === search) continue
        let step = (here + weightOf(next, nc, nr)) / 2
        if (k > 3) {
          // Not between two land cells that touch at a corner
          const side = weightOf(cell + dc, nc, r)
          const other = weightOf(next - dc, c, nr)
          step = Math.max(step, Math.min(side, other)) * Math.SQRT2
        }
        const total = cost[cell] + step
        if (seen[next] === search && cost[next] <= total) continue
        const x = nc - goalCol
        const y = nr - goalRow
        const toGo = Math.sqrt(x * x + y * y)
        if (total + toGo >= maxCost) continue
        seen[next] = search
        cost[next] = total
        from[next] = cell
        heap.push(total + toGo * GREED, next)
      }
    }
    if (seen[goal] !== search) return null

    // The ends themselves, and the middles of the cells between them
    const cells: number[] = []
    for (let cell = from[goal]; cell > -1 && cell !== start; cell = from[cell])
      cells.push(cell)
    const line = [ax, ay]
    for (const cell of cells.reverse())
      line.push(
        (cell % cols) + left + 0.5,
        Math.floor(cell / cols) + top + 0.5
      )
    line.push(bx, by)

    const pulled = this.pullTight(line)
    return pathLength(pulled) <= maxLength ? pulled : null
  }

  /** Leaves out the points that a straight line can skip without more land */
  private pullTight(line: Line): Line {
    const n = line.length / 2
    const along = [0]
    for (let i = 1; i < n; i++)
      along.push(
        along[i - 1] + this.costBetween(line, i - 1, i)
      )
    const out = [line[0], line[1]]
    let at = 0
    while (at < n - 1) {
      let to = at + 1
      for (let i = at + 2; i < n; i++) {
        if (this.costBetween(line, at, i) > along[i] - along[at] + 1e-6) break
        to = i
      }
      out.push(line[to * 2], line[to * 2 + 1])
      at = to
    }
    return out
  }

  private costBetween(line: Line, i: number, j: number) {
    return lineCost(
      this.mask,
      line[i * 2],
      line[i * 2 + 1],
      line[j * 2],
      line[j * 2 + 1]
    )
  }

  /**
   * Reroutes the steps of a track that cross land. `positions` has the
   * track's `[lng, lat]` frames from `offset`: `steps` steps of
   * `framesPerStep` frames, and a last frame. The frames on the forecast's
   * own points are not moved. Returns how many steps were changed.
   */
  reroute(
    positions: Float32Array,
    offset: number,
    steps: number,
    framesPerStep: number
  ): number {
    const { mask } = this
    let changed = 0
    const curve: Line = new Array((framesPerStep + 1) * 2)
    for (let s = 0; s < steps; s++) {
      const start = offset + s * framesPerStep * 2
      for (let i = 0; i <= framesPerStep; i++) {
        curve[i * 2] = lngToCell(positions[start + i * 2])
        curve[i * 2 + 1] = latToCell(positions[start + i * 2 + 1])
      }
      const cost = pathCost(mask, curve)
      // Also false for a missing (NaN) position
      if (!(cost > pathLength(curve) + 1e-6)) continue

      const end = framesPerStep * 2
      const cellMeters =
        (EARTH_METERS / WORLD_CELLS) *
        Math.cos((positions[start + 1] * Math.PI) / 180)
      const line = this.route(
        curve[0],
        curve[1],
        curve[end],
        curve[end + 1],
        cost,
        Math.max(MAX_ROUTE_METERS / cellMeters, pathLength(curve))
      )
      if (!line) continue
      const frames = spreadFrames(line, framesPerStep)
      if (pathCost(mask, frames) >= cost) continue

      for (let i = 1; i < framesPerStep; i++) {
        positions[start + i * 2] = cellToLng(frames[i * 2])
        positions[start + i * 2 + 1] = cellToLat(frames[i * 2 + 1])
      }
      changed++
    }
    return changed
  }
}

/**
 * `count` + 1 points along `line`, as evenly spaced as they can be with one on
 * each of its corners: the paths are drawn straight from frame to frame, and
 * would otherwise cut the corners, which are on the shore.
 */
export function spreadFrames(line: Line, count: number): Line {
  const corners = line.slice()
  // More corners than frames: do without those that matter least
  while (corners.length / 2 > count + 1) {
    let least = 2
    let loss = Infinity
    for (let i = 2; i < corners.length - 2; i += 2) {
      const [ax, ay, bx, by, cx, cy] = corners.slice(i - 2, i + 4)
      const extra =
        Math.hypot(bx - ax, by - ay) +
        Math.hypot(cx - bx, cy - by) -
        Math.hypot(cx - ax, cy - ay)
      if (extra < loss) {
        loss = extra
        least = i
      }
    }
    corners.splice(least, 2)
  }

  const total = pathLength(corners)
  const last = corners.length / 2 - 1
  const out = [corners[0], corners[1]]
  let along = 0
  let frame = 0
  for (let i = 1; i <= last; i++) {
    const [ax, ay, bx, by] = corners.slice(i * 2 - 2, i * 2 + 2)
    along += Math.hypot(bx - ax, by - ay)
    // The nearest frame that leaves one for every corner before and after
    const to =
      i === last
        ? count
        : Math.min(
            count - (last - i),
            Math.max(frame + 1, Math.round((along / (total || 1)) * count))
          )
    for (let f = frame + 1; f <= to; f++) {
      const t = (f - frame) / (to - frame)
      out.push(ax + (bx - ax) * t, ay + (by - ay) * t)
    }
    frame = to
  }
  return out
}
