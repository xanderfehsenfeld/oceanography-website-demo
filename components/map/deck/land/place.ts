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
function cellsOf(grid: LandGrid, box: Spot, margin = 0) {
  const { cell, cols, rows } = grid
  return {
    c0: Math.max(0, Math.floor((box.x - margin) / cell)),
    r0: Math.max(0, Math.floor((box.y - margin) / cell)),
    c1: Math.min(cols, Math.ceil((box.x + box.width + margin) / cell)),
    r1: Math.min(rows, Math.ceil((box.y + box.height + margin) / cell)),
  }
}

const inside = (grid: LandGrid, box: Spot) =>
  box.x >= 0 &&
  box.y >= 0 &&
  box.x + box.width <= grid.cols * grid.cell &&
  box.y + box.height <= grid.rows * grid.cell

/**
 * A spot on the land for each panel, or null for a panel that does not fit.
 * Panels are placed in the order given, so the first has the pick.
 *
 *   - A panel keeps the spot it had (`previous`) while that is still free:
 *     panels do not wander when the map moves a little.
 *   - Otherwise it goes to the free spot nearest where it was; a panel
 *     placed for the first time goes as near as it can to under the one
 *     placed before it, and the first of all to the map's top right
 *     corner. So the panels gather in a column on one part of the land
 *     instead of scattering.
 *   - A panel that fits nowhere at its first size is tried at its next.
 *   - Spots a cell clear of the shore are preferred to spots that touch
 *     it.
 */
export function placePanels(
  grid: LandGrid,
  requests: PanelRequest[],
  previous: ReadonlyMap<string, Spot | null> = new Map()
): Map<string, Spot | null> {
  const { cols, rows, cell } = grid
  const taken = Uint8Array.from(grid.taken)
  const placed = new Map<string, Spot | null>()
  // Where the next new panel would like its top right corner: at first the
  // map's, then just under the panel placed before it
  let corner = { x: cols * cell, y: 0 }

  const occupy = (spot: Spot) => {
    const { c0, r0, c1, r1 } = cellsOf(grid, spot, PANEL_GAP_PX)
    for (let r = r0; r < r1; r++) taken.fill(1, r * cols + c0, r * cols + c1)
  }

  for (const { id, sizes } of requests) {
    let spot: Spot | null = null
    const before = previous.get(id) ?? null

    for (let size = 0; size < sizes.length && !spot; size++) {
      const { width, height } = sizes[size]
      if (before && before.width === width && before.height === height) {
        const { c0, r0, c1, r1 } = cellsOf(grid, before)
        if (
          inside(grid, before) &&
          sums(taken, cols, rows)(c0, r0, c1, r1) === 0
        ) {
          spot = { ...before, size }
          break
        }
      }

      const w = Math.ceil(width / cell)
      const h = Math.ceil(height / cell)
      if (w <= 0 || h <= 0 || w > cols || h > rows) continue

      // The top left corner the panel would like
      const want = before ?? { x: corner.x - width, y: corner.y }
      for (const clearance of SHORE_CLEARANCE) {
        const shore = grow(grid.water, cols, rows, clearance)
        const blocked = taken.map((t, i) => t | shore[i])
        const count = sums(blocked, cols, rows)
        let best = Infinity
        for (let r = 0; r + h <= rows; r++)
          for (let c = 0; c + w <= cols; c++) {
            if (count(c, r, c + w, r + h) !== 0) continue
            const x = c * cell
            const y = r * cell
            const distance = (x - want.x) ** 2 + (y - want.y) ** 2
            if (distance < best) {
              best = distance
              spot = { x, y, width, height, size }
            }
          }
        if (spot) break
      }
    }

    placed.set(id, spot)
    if (spot) {
      occupy(spot)
      corner = {
        x: spot.x + spot.width,
        y: spot.y + spot.height + PANEL_GAP_PX,
      }
    }
  }
  return placed
}
