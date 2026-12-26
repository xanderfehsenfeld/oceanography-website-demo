import type { OceanGrid } from "./grid"

/** One line between cells, from its one end to the other */
export type GridLine = [from: [number, number], to: [number, number]]

const DEGREE_M = 111_200

/** The narrowest of the cells, degrees of longitude: 1° is about as wide on
 * the map as the latitude of a cell that is as high as it is wide */
function narrowest({ lonEdges }: OceanGrid) {
  let least = Infinity
  for (let i = 1; i < lonEdges.length; i++)
    least = Math.min(least, lonEdges[i] - lonEdges[i - 1])
  return least
}

/**
 * Every how many lines to draw one, for the smallest cells to be `leastPx`
 * apart: a power of two, so that zooming in adds lines between those that are
 * there. The same share of them everywhere, or the grid would look even.
 */
export function everyNthLine(grid: OceanGrid, zoom: number, leastPx: number) {
  const cellPx = (narrowest(grid) * 512 * 2 ** zoom) / 360
  return 2 ** Math.max(0, Math.ceil(Math.log2(leastPx / cellPx)))
}

/**
 * The edges of the cells that are sea in the model, each as long as it runs
 * along such cells. They end where the model's own coast is, in steps.
 */
export function gridLines(
  { rows, cols, latEdges, lonEdges }: OceanGrid,
  isSea: (cell: number) => boolean,
  every = 1
): GridLine[] {
  const lines: GridLine[] = []
  /** Along one edge: the runs in which there is sea on either side of it */
  const run = (
    length: number,
    isBeside: (i: number) => boolean,
    add: (first: number, end: number) => void
  ) => {
    let first = -1
    for (let i = 0; i <= length; i++) {
      const is = i < length && isBeside(i)
      if (is && first < 0) first = i
      if (!is && first >= 0) {
        add(first, i)
        first = -1
      }
    }
  }
  for (let r = 0; r <= rows; r += every)
    run(
      cols,
      (c) =>
        (r > 0 && isSea((r - 1) * cols + c)) ||
        (r < rows && isSea(r * cols + c)),
      (first, end) =>
        lines.push([
          [lonEdges[first], latEdges[r]],
          [lonEdges[end], latEdges[r]],
        ])
    )
  for (let c = 0; c <= cols; c += every)
    run(
      rows,
      (r) =>
        (c > 0 && isSea(r * cols + c - 1)) || (c < cols && isSea(r * cols + c)),
      (first, end) =>
        lines.push([
          [lonEdges[c], latEdges[first]],
          [lonEdges[c], latEdges[end]],
        ])
    )
  return lines
}

/** How wide (east to west) and high (north to south) a cell is, m */
export const cellSize = (
  { lat, latEdges, lonEdges }: OceanGrid,
  { row, col }: { row: number; col: number }
): [width: number, height: number] => [
  (lonEdges[col + 1] - lonEdges[col]) *
    DEGREE_M *
    Math.cos((lat[row] * Math.PI) / 180),
  (latEdges[row + 1] - latEdges[row]) * DEGREE_M,
]

/** The model's layers of depth, everywhere as many */
export const LAYERS = 30
/** How the model spaces them: its "S-coordinate" (ROMS: Vtransform 2,
 * Vstretching 4), closest together at the surface and somewhat at the floor.
 * Within 1% of the depths in the cross-sections' data (oceanpipe/sections.py) */
const THETA_SURFACE = 4
const THETA_FLOOR = 2
const CRITICAL_M = 10

/** How deep a layer's lower face is, m, where the sea is `depth` deep: 0 is
 * the surface, `LAYERS` the sea floor. The water is taken to be at rest. */
export function layerDepth(depth: number, layer: number) {
  const s = -layer / LAYERS
  const surface =
    (1 - Math.cosh(THETA_SURFACE * s)) / (Math.cosh(THETA_SURFACE) - 1)
  const stretched =
    (Math.exp(THETA_FLOOR * surface) - 1) / (1 - Math.exp(-THETA_FLOOR))
  return (
    (-depth * (CRITICAL_M * s + depth * stretched)) / (CRITICAL_M + depth) || 0
  )
}

/** A corner between cells, and how deep the sea is there, m */
export type WallPost = [lng: number, lat: number, depth: number]

/**
 * Where some of the sea's cells are cut from the rest of it: the sides of the
 * cells along the cut, by their corners. Not along the coast, where there is
 * no more sea to cut through.
 */
export function gridWalls(
  { rows, cols, latEdges, lonEdges }: OceanGrid,
  /** NaN on land */
  depths: ArrayLike<number>,
  isShown: (cell: number) => boolean,
  every = 1
): { sides: [WallPost, WallPost][]; posts: WallPost[] } {
  const sides: [WallPost, WallPost][] = []
  const posts = new Map<number, WallPost>()
  /** As deep as the cells round it on average: the model's layers go on from
   * cell to cell, not in steps */
  const corner = (r: number, c: number): WallPost => {
    let sum = 0
    let count = 0
    for (let y = Math.max(0, r - 1); y <= Math.min(rows - 1, r); y++)
      for (let x = Math.max(0, c - 1); x <= Math.min(cols - 1, c); x++) {
        const depth = depths[y * cols + x]
        if (Number.isNaN(depth)) continue
        sum += depth
        count++
      }
    return [lonEdges[c], latEdges[r], count ? sum / count : 0]
  }
  /** Beyond the end of the model there is sea too */
  const isCut = (cell: number, r: number, c: number) => {
    if (r < 0 || r >= rows || c < 0 || c >= cols) return true
    return !Number.isNaN(depths[cell]) && !isShown(cell)
  }
  const add = (from: [number, number], to: [number, number]) => {
    sides.push([corner(...from), corner(...to)])
    // Only where one of the lines that are drawn meets the side
    const along = from[0] === to[0] ? 1 : 0
    for (const at of [from, to])
      if (at[along] % every === 0)
        posts.set(at[0] * (cols + 1) + at[1], corner(...at))
  }
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const cell = r * cols + c
      if (Number.isNaN(depths[cell]) || !isShown(cell)) continue
      if (isCut(cell - cols, r - 1, c)) add([r, c], [r, c + 1])
      if (isCut(cell + cols, r + 1, c)) add([r + 1, c], [r + 1, c + 1])
      if (isCut(cell - 1, r, c - 1)) add([r, c], [r + 1, c])
      if (isCut(cell + 1, r, c + 1)) add([r, c + 1], [r + 1, c + 1])
    }
  return { sides, posts: [...posts.values()] }
}
