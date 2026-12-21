/**
 * Where panels go on the land. The map is cut into square cells; a cell is
 * `taken` when it holds water (where the data is), sits under one of the
 * map's own controls, or is otherwise not to be covered. A panel may be put
 * wherever a box of its size is entirely free.
 *
 * Pure: no DOM, no deck.gl. `occupancy.ts` makes the grid.
 */

export interface LandGrid {
  cols: number
  rows: number
  /** Side of a cell, px */
  cell: number
  /** 1 where a panel may not be: water, controls, the map's edge */
  taken: Uint8Array
  /** 1 where there is water: panels keep a little clear of it if they can */
  water: Uint8Array
}

export interface PanelSize {
  width: number
  height: number
}

export interface PanelRequest {
  id: string
  /** The sizes the panel can be drawn at, the one it would rather have first */
  sizes: PanelSize[]
  /**
   * How important it is: 1 is placed first and is not held to the budget.
   * Panels of one rank are placed in the order given.
   */
  priority?: number
  /** The reader has just asked for it: not held to the budget either */
  asked?: boolean
}

export interface Spot {
  /** Top-left corner on the map, px */
  x: number
  y: number
  width: number
  height: number
  /** Which of the request's sizes this is */
  size: number
}

/** Rank of a panel that does not say */
export const DEFAULT_PRIORITY = 3
/** Panels already on the land may go this much over the budget, so that a
 * small move of the map does not make one come and go */
const BUDGET_SLACK = 1.1

/**
 * How much nearer the right edge a new arrangement must bring the panels,
 * px each on average, for them to be moved when they could stay
 */
const WORTH_MOVING_PX = 40

/** Space kept between two panels, px */
export const PANEL_GAP_PX = 8
/** Cells a panel stays away from the water when there is room to */
const SHORE_CLEARANCE = [1, 0]

/** Summed-area table of a 0/1 grid: (cols + 1) x (rows + 1) */
function sums(bits: Uint8Array, cols: number, rows: number) {
  const table = new Int32Array((cols + 1) * (rows + 1))
  for (let r = 0; r < rows; r++) {
    let run = 0
    for (let c = 0; c < cols; c++) {
      run += bits[r * cols + c]
      table[(r + 1) * (cols + 1) + c + 1] = table[r * (cols + 1) + c + 1] + run
    }
  }
  return (c0: number, r0: number, c1: number, r1: number) =>
    table[r1 * (cols + 1) + c1] -
    table[r0 * (cols + 1) + c1] -
    table[r1 * (cols + 1) + c0] +
    table[r0 * (cols + 1) + c0]
}

/** `bits` grown by `by` cells in every direction (a square brush). */
export function grow(
  bits: Uint8Array,
  cols: number,
  rows: number,
  by: number
): Uint8Array {
  if (by <= 0) return bits
  const count = sums(bits, cols, rows)
  const out = new Uint8Array(bits.length)
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      out[r * cols + c] =
        count(
          Math.max(0, c - by),
          Math.max(0, r - by),
          Math.min(cols, c + by + 1),
          Math.min(rows, r + by + 1)
        ) > 0
          ? 1
          : 0
  return out
}

/** The cells a box covers: from (c0, r0) up to but not including (c1, r1). */
function cellsOf(grid: LandGrid, box: Box, margin = 0) {
  const { cell, cols, rows } = grid
  return {
    c0: Math.max(0, Math.floor((box.x - margin) / cell)),
    r0: Math.max(0, Math.floor((box.y - margin) / cell)),
    c1: Math.min(cols, Math.ceil((box.x + box.width + margin) / cell)),
    r1: Math.min(rows, Math.ceil((box.y + box.height + margin) / cell)),
  }
}

type Box = Pick<Spot, "x" | "y" | "width" | "height">

const inside = (grid: LandGrid, box: Box) =>
  box.x >= 0 &&
  box.y >= 0 &&
  box.x + box.width <= grid.cols * grid.cell &&
  box.y + box.height <= grid.rows * grid.cell

const rightOf = (box: Box) => box.x + box.width
const bottomOf = (box: Box) => box.y + box.height

/** Whether two panels are nearer each other than the gap between panels */
const tooClose = (a: Box, b: Box) =>
  a.x < rightOf(b) + PANEL_GAP_PX &&
  b.x < rightOf(a) + PANEL_GAP_PX &&
  a.y < bottomOf(b) + PANEL_GAP_PX &&
  b.y < bottomOf(a) + PANEL_GAP_PX

const priorityOf = ({ priority = DEFAULT_PRIORITY }: PanelRequest) => priority

/**
 * A spot on the land for each panel, or null for a panel that does not fit.
 *
 *   - Panels are placed in order of `priority`, so the first has the pick.
 *   - They make a column down from the map's top right corner, their right
 *     edges in line. A panel takes the highest place in the column that is
 *     free, at the first of its sizes that has one. A panel the column has
 *     no place for goes as far right as it can, and then as high.
 *   - Spots a cell clear of the shore are preferred to spots that touch it.
 *   - `budget` is the most of the free land the panels may cover together,
 *     0 to 1, so that they do not wall the land up. What is over it gets
 *     null.
 *   - When the same panels can all stay where they were (`previous`) they
 *     do, unless a new arrangement has room for more of them or is clearly
 *     neater: panels do not wander when the map moves a little.
 */
export function placePanels(
  grid: LandGrid,
  requests: PanelRequest[],
  previous: ReadonlyMap<string, Spot | null> = new Map(),
  { budget = Infinity }: { budget?: number } = {}
): Map<string, Spot | null> {
  const ranked = [...requests].sort((a, b) => priorityOf(a) - priorityOf(b))
  let free = 0
  for (const t of grid.taken) if (!t) free++
  const allowed = free * grid.cell ** 2 * budget

  const fresh = arrange(grid, ranked, allowed)
  const kept = stillGood(grid, ranked, previous, allowed * BUDGET_SLACK)
  if (!kept) return fresh

  const [old, now] = [kept, fresh].map((spots) =>
    [...spots.values()].filter((spot) => spot !== null)
  )
  if (now.length > old.length) return fresh
  // How far the panels are from the right edge, all together
  const slack = (spots: Spot[]) =>
    spots.reduce((sum, s) => sum + grid.cols * grid.cell - rightOf(s), 0)
  return now.length === old.length &&
    slack(old) - slack(now) > WORTH_MOVING_PX * old.length
    ? fresh
    : kept
}

/** The spots the panels had, if they are for the same panels and still free. */
function stillGood(
  grid: LandGrid,
  requests: PanelRequest[],
  previous: ReadonlyMap<string, Spot | null>,
  allowed: number
) {
  if (previous.size !== requests.length) return null
  const count = sums(grid.taken, grid.cols, grid.rows)
  const kept = new Map<string, Spot | null>()
  let covered = 0
  for (const request of requests) {
    const spot = previous.get(request.id)
    if (spot === undefined) return null
    kept.set(request.id, spot)
    if (!spot) {
      // Just asked for: worth a new look
      if (request.asked) return null
      continue
    }
    const size = request.sizes[spot.size]
    if (size?.width !== spot.width || size.height !== spot.height) return null
    const { c0, r0, c1, r1 } = cellsOf(grid, spot)
    if (!inside(grid, spot) || count(c0, r0, c1, r1) !== 0) return null
    covered += spot.width * spot.height
    if (priorityOf(request) > 1 && !request.asked && covered > allowed)
      return null
  }
  return kept
}

/** The panels laid out from nothing, the most important first. */
function arrange(
  grid: LandGrid,
  ranked: PanelRequest[],
  allowed: number
): Map<string, Spot | null> {
  const { cols, rows, cell } = grid
  const placed = new Map<string, Spot | null>()
  const spots: Spot[] = []
  let covered = 0

  // Free cells, first keeping off the shore, then right up to it
  const counts = SHORE_CLEARANCE.map((by) => {
    const shore = grow(grid.water, cols, rows, by)
    return sums(
      grid.taken.map((t, i) => t | shore[i]),
      cols,
      rows
    )
  })
  const isFree = (count: (typeof counts)[number], box: Box) => {
    const { c0, r0, c1, r1 } = cellsOf(grid, box)
    return (
      inside(grid, box) &&
      count(c0, r0, c1, r1) === 0 &&
      !spots.some((other) => tooClose(box, other))
    )
  }

  /** The highest free place with its right edge at `right` */
  const highest = (
    count: (typeof counts)[number],
    size: PanelSize,
    right: number
  ): Box | null => {
    const at = (y: number): Box => ({ ...size, x: right - size.width, y })
    // Just under each panel, so that the gaps are even, or on any row
    const tops = [
      ...spots.map((spot) => bottomOf(spot) + PANEL_GAP_PX),
      ...Array.from({ length: rows }, (_, r) => r * cell),
    ].sort((a, b) => a - b)
    const top = tops.find((y) => isFree(count, at(y)))
    return top === undefined ? null : at(top)
  }

  const find = (request: PanelRequest): Spot | null => {
    const affordable = ({ width, height }: PanelSize) =>
      priorityOf(request) <= 1 ||
      request.asked ||
      covered + width * height <= allowed
    const sizes = request.sizes
      .map((size, i) => ({ ...size, size: i }))
      .filter((s) => s.width > 0 && s.height > 0 && affordable(s))

    if (spots.length > 0)
      for (const { size, ...box } of sizes)
        for (const count of counts) {
          const spot = highest(count, box, rightOf(spots[0]))
          if (spot) return { ...spot, size }
        }
    // Just left of each panel, so that columns are one gap apart, or on any
    // cell, from the right
    const rights = [
      ...spots.map((spot) => spot.x - PANEL_GAP_PX),
      ...Array.from({ length: cols }, (_, c) => (c + 1) * cell),
    ].sort((a, b) => b - a)
    for (const { size, ...box } of sizes)
      for (const count of counts)
        for (const right of rights) {
          const spot = highest(count, box, right)
          if (spot) return { ...spot, size }
        }
    return null
  }

  for (const request of ranked) {
    const spot = find(request)
    placed.set(request.id, spot)
    if (!spot) continue
    spots.push(spot)
    covered += spot.width * spot.height
  }
  return placed
}
