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
