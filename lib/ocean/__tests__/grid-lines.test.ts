import { expect, test } from "vitest"

import { buildGrid } from "../grid"
import { cellSize, everyNthLine, gridLines } from "../grid-lines"

// Cells of 0.01° in the west, wider toward the east
const grid = buildGrid({
  lat: [47, 47.01, 47.02],
  lon: [-123, -122.99, -122.97, -122.93],
  rowStart: 0,
  colStart: 0,
  nativeShape: [3, 4],
  regions: [],
} as never)

test("the lines are the edges of the sea's cells only", () => {
  // One cell in the middle of the west side
  const lines = gridLines(grid, (cell) => cell === 4)
  const [west, east] = grid.lonEdges
  const [, south, north] = grid.latEdges
  expect(lines).toEqual([
    [
      [west, south],
      [east, south],
    ],
    [
      [west, north],
      [east, north],
    ],
    [
      [west, south],
      [west, north],
    ],
    [
      [east, south],
      [east, north],
    ],
  ])
})

test("land breaks a line in two", () => {
  // The third column is land from north to south
  const lines = gridLines(grid, (cell) => cell % 4 !== 2)
  const along = lines.filter(([from, to]) => from[1] === to[1])
  expect(along).toHaveLength(2 * 4)
})

test("fewer lines are some of all of them", () => {
  const all = gridLines(grid, () => true).map(String)
  const some = gridLines(grid, () => true, 2).map(String)
  expect(all).toHaveLength(4 + 5)
  expect(some).toHaveLength(2 + 3)
  expect(all).toEqual(expect.arrayContaining(some))
})

test("more of them the closer it is", () => {
  const every = [6, 9, 12, 15].map((zoom) => everyNthLine(grid, zoom, 7))
  expect(every).toEqual([8, 1, 1, 1])
  // Never closer together than asked for
  const px = (0.01 * 512 * 2 ** 6) / 360
  expect(px * every[0]).toBeGreaterThanOrEqual(7)
})

test("a cell's size is in metres", () => {
  const [width, height] = cellSize(grid, { row: 1, col: 0 })
  expect(height).toBeCloseTo(1112, 0)
  expect(width).toBeCloseTo(1112 * Math.cos((47.01 * Math.PI) / 180), 0)
})
