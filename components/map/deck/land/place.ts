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
  /**
   * 1 where nothing may ever go, not even a panel that must be shown: the
   * map's edge and its controls. Without it, taken cells that are not water.
   */
  blocked?: Uint8Array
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
  /**
   * Never left without a spot: when no free land fits it, it goes where it
   * covers the least water, toward the right (`Spot.over`)
   */
  always?: boolean
  /**
   * Its size in the map's home column (`PlaceOptions.home`), where it is
   * drawn when it gets no spot: a panel that `always` has keeps clear of it.
   * A request with no `sizes` is only that.
   */
  home?: PanelSize
}

export interface Spot {
  /** Top-left corner on the map, px */
  x: number
  y: number
  width: number
  height: number
  /** Which of the request's sizes this is */
  size: number
  /** Over the water: there was no free land for a panel that `always` has */
  over?: boolean
}

export interface PlaceOptions {
  /**
   * The most of the free land the panels may cover together, 0 to 1, so
   * that they do not wall the land up
   */
  budget?: number
  /** Top-left of the column of panels at home on the map, and its gap, px */
  home?: { x: number; y: number; gap: number }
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

/**
 * For a panel put over the water: what a column further from the map's
 * right edge, and a row further from its top, cost, in cells of water
 * covered. The panel goes where it hides the least, and between places
 * that hide about the same, to the top right.
 */
const RIGHT_BIAS = 2
const TOP_BIAS = 0.5
/** What a cell of another panel covered costs, in cells of water */
const OVERLAP_COST = 20
/** It stays where it was over the water unless a place hides this much less */
const OVER_STICKINESS = 1.15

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
 *   - A panel that `always` has a spot, if there is room on the map at all:
 *     with no free land for it, it goes over the water, where it covers the
 *     least, toward the top right, and clear of the panels in the home
 *     column (`home`).
 */
export function placePanels(
  grid: LandGrid,
  requests: PanelRequest[],
  previous: ReadonlyMap<string, Spot | null> = new Map(),
  { budget = Infinity, home }: PlaceOptions = {}
): Map<string, Spot | null> {
  const ranked = [...requests].sort((a, b) => priorityOf(a) - priorityOf(b))
  let free = 0
  for (const t of grid.taken) if (!t) free++
  const allowed = free * grid.cell ** 2 * budget

  const tables = tablesOf(grid)
  const layOut = (column?: number, overWater = true) =>
    arrange(grid, tables, ranked, allowed, previous, requests, home, {
      column,
      overWater,
    })
  // Columns are tried without looking over the water, which is slow: only
  // the arrangement chosen is laid out again with it
  const column = oneColumn(grid, layOut(undefined, false), (right) =>
    layOut(right, false)
  )
  const fresh = layOut(column)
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

/** Cells between the columns first tried for one column of panels */
const COLUMN_STEP = 4

/** The panels on the land (not over the water) */
const landed = (spots: ReadonlyMap<string, Spot | null>) =>
  [...spots.values()].filter((spot): spot is Spot => !!spot && !spot.over)

/**
 * The right edge of one column for all the panels, rather than side by
 * side, when one, as far right as it can be, has room for as many of them
 * on the land as `spread` has: a column reads better than a row and keeps
 * more of the map clear in one piece. Undefined to keep `spread`.
 */
function oneColumn(
  grid: LandGrid,
  spread: Map<string, Spot | null>,
  inColumn: (right: number) => Map<string, Spot | null>
): number | undefined {
  const onLand = landed(spread)
  if (new Set(onLand.map(rightOf)).size < 2) return undefined
  const narrowest = Math.min(...onLand.map((spot) => spot.width))
  const fits = (c: number) =>
    landed(inColumn(c * grid.cell)).length >= onLand.length
  // Every few cells from the right, then cell by cell back towards it
  for (let c = grid.cols; c * grid.cell >= narrowest; c -= COLUMN_STEP)
    if (fits(c)) {
      let best = c
      for (let k = c + 1; k < Math.min(grid.cols + 1, c + COLUMN_STEP); k++)
        if (fits(k)) best = k
      return best * grid.cell
    }
  return undefined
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
    // Over the water: perhaps there is land for it now
    if (spot.over) return null
    const { c0, r0, c1, r1 } = cellsOf(grid, spot)
    if (!inside(grid, spot) || count(c0, r0, c1, r1) !== 0) return null
    covered += spot.width * spot.height
    if (priorityOf(request) > 1 && !request.asked && covered > allowed)
      return null
  }
  return kept
}

type Count = ReturnType<typeof sums>

interface Tables {
  /** Free cells, first keeping off the shore, then right up to it */
  counts: Count[]
  /** Cells nothing may cover: the map's edge and controls */
  hard: Count
  /** Water cells */
  wet: Count
}

/** What every arrangement on a grid counts with: made once per placing */
function tablesOf(grid: LandGrid): Tables {
  const { cols, rows } = grid
  const counts = SHORE_CLEARANCE.map((by) => {
    const shore = grow(grid.water, cols, rows, by)
    return sums(
      grid.taken.map((t, i) => t | shore[i]),
      cols,
      rows
    )
  })
  const blocked =
    grid.blocked ?? grid.taken.map((t, i) => (t && !grid.water[i] ? 1 : 0))
  return {
    counts,
    hard: sums(blocked, cols, rows),
    wet: sums(grid.water, cols, rows),
  }
}

/** The panels laid out from nothing, the most important first. */
function arrange(
  grid: LandGrid,
  { counts, hard, wet }: Tables,
  ranked: PanelRequest[],
  allowed: number,
  previous: ReadonlyMap<string, Spot | null>,
  given: PanelRequest[],
  home: PlaceOptions["home"],
  {
    column,
    overWater,
  }: {
    /** The right edge of the one column all panels must be in, px */
    column?: number
    /** Whether a panel that `always` has one gets a spot over the water */
    overWater: boolean
  }
): Map<string, Spot | null> {
  const { cols, rows, cell } = grid
  const placed = new Map<string, Spot | null>()
  const spots: Spot[] = []
  let covered = 0

  /** The panels in the home column, as they are for the panel being placed */
  let homes: Box[] = []
  const isFree = (count: (typeof counts)[number], box: Box) => {
    const { c0, r0, c1, r1 } = cellsOf(grid, box)
    return (
      inside(grid, box) &&
      count(c0, r0, c1, r1) === 0 &&
      !spots.some((other) => tooClose(box, other)) &&
      !homes.some((other) => tooClose(box, other))
    )
  }

  /** The highest free place with its right edge at `right` */
  const highest = (
    count: (typeof counts)[number],
    size: PanelSize,
    right: number
  ): Box | null => {
    const x = right - size.width
    if (x < 0 || size.height > rows * cell) return null
    const at = (y: number): Box => ({ ...size, x, y })
    // Just under each panel, so that the gaps are even, or on any row: the
    // highest of those that is free
    let top = Infinity
    for (const spot of spots) {
      const y = bottomOf(spot) + PANEL_GAP_PX
      if (y < top && isFree(count, at(y))) top = y
    }
    let r = 0
    while (r * cell < top && r * cell + size.height <= rows * cell) {
      const box = at(r * cell)
      if (isFree(count, box)) {
        top = r * cell
        break
      }
      // Past the lowest taken row the box covers, at once: no row above it
      // can be free either
      const { c0, r0, c1, r1 } = cellsOf(grid, box)
      if (count(c0, r0, c1, r1) === 0) {
        r++
        continue
      }
      let lo = r0
      let hi = r1 - 1
      while (lo < hi) {
        const mid = (lo + hi + 1) >> 1
        if (count(c0, mid, c1, r1) > 0) lo = mid
        else hi = mid - 1
      }
      r = Math.max(r + 1, lo + 1)
    }
    return top === Infinity ? null : at(top)
  }

  const find = (request: PanelRequest): Spot | null => {
    const affordable = ({ width, height }: PanelSize) =>
      priorityOf(request) <= 1 ||
      request.asked ||
      covered + width * height <= allowed
    const sizes = request.sizes
      .map((size, i) => ({ ...size, size: i }))
      .filter((s) => s.width > 0 && s.height > 0 && affordable(s))

    const columnAt = column ?? (spots.length > 0 ? rightOf(spots[0]) : null)
    if (columnAt !== null)
      for (const { size, ...box } of sizes)
        for (const count of counts) {
          const spot = highest(count, box, columnAt)
          if (spot) return { ...spot, size }
        }
    if (column !== undefined) return null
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

  /** The panels in the home column: those without a spot, so far */
  const homeBoxes = (): Box[] => {
    if (!home) return []
    const boxes: Box[] = []
    let y = home.y
    for (const request of given) {
      const spot = placed.get(request.id)
      const atHome =
        spot === null || (spot === undefined && request.sizes.length === 0)
      if (!request.home || !atHome) continue
      boxes.push({ ...request.home, x: home.x, y })
      y += request.home.height + home.gap
    }
    return boxes
  }

  for (const request of ranked) {
    homes = homeBoxes()
    const spot =
      find(request) ??
      (request.always && overWater
        ? over(
            grid,
            hard,
            wet,
            request,
            [...spots, ...homes],
            previous.get(request.id)
          )
        : null)
    placed.set(request.id, spot)
    if (!spot) continue
    spots.push(spot)
    covered += spot.width * spot.height
  }
  return placed
}

/**
 * A place for a panel that must be shown and has no free land: the one that
 * covers the least water, toward the top right, clear of the map's edge, its
 * controls and the `others`. With no such place, it may cover others, as
 * little as it can, and on a map too small even for that it goes to the
 * top right corner. Where it was (`before`) it stays, unless that is now
 * clearly worse.
 */
function over(
  grid: LandGrid,
  hard: Count,
  wet: Count,
  request: PanelRequest,
  others: Box[],
  before: Spot | null | undefined
): Spot | null {
  const { cols, rows, cell } = grid
  /** How much of `box` other panels cover, in cells */
  const covering = (box: Box) =>
    others.reduce((sum, other) => {
      const w =
        Math.min(rightOf(box), rightOf(other)) - Math.max(box.x, other.x)
      const h =
        Math.min(bottomOf(box), bottomOf(other)) - Math.max(box.y, other.y)
      return w > 0 && h > 0 ? sum + (w * h) / cell ** 2 : sum
    }, 0)
  /**
   * What a place costs: the water it hides, and how far it is from the top
   * right. `overlap` lets it cover other panels, at a high price, for a map
   * with no room for it beside them.
   */
  const cost = (box: Box, size: number, overlap = false) => {
    if (!inside(grid, box)) return Infinity
    if (!overlap && others.some((other) => tooClose(box, other)))
      return Infinity
    const { c0, r0, c1, r1 } = cellsOf(grid, box)
    if (hard(c0, r0, c1, r1) > 0) return Infinity
    return (
      wet(c0, r0, c1, r1) +
      (overlap ? OVERLAP_COST * covering(box) : 0) +
      RIGHT_BIAS * ((cols * cell - rightOf(box)) / cell) +
      TOP_BIAS * (box.y / cell) +
      // the larger size, when it hides no more
      size
    )
  }

  let best: Spot | null = null
  let bestCost = Infinity
  for (const overlap of [false, true]) {
    for (const [size, { width, height }] of request.sizes.entries()) {
      if (width <= 0 || height <= 0) continue
      for (let c = cols; c * cell - width >= 0; c--)
        for (let r = 0; r * cell + height <= rows * cell; r++) {
          const box = { x: c * cell - width, y: r * cell, width, height }
          const value = cost(box, size, overlap)
          if (value < bestCost) {
            bestCost = value
            best = { ...box, size, over: true }
          }
        }
    }
    if (best) break
  }
  // A map too small for it anywhere: the top right corner, at its smallest
  if (!best) {
    const size = request.sizes.length - 1
    const { width, height } = request.sizes[size] ?? {}
    if (!width || !height) return null
    return {
      x: Math.max(0, cols * cell - width),
      y: 0,
      width,
      height,
      size,
      over: true,
    }
  }
  if (!best || !before) return best

  // Where it was: the same top right corner, at the size it has now
  const { width, height } = request.sizes[before.size] ?? {}
  if (!width || !height) return best
  const stay = { x: rightOf(before) - width, y: before.y, width, height }
  return cost(stay, before.size, true) <= bestCost * OVER_STICKINESS + 10
    ? { ...stay, size: before.size, over: true }
    : best
}
