import { expect, test } from "vitest"

import { buildGrid } from "../grid"
import {
  cellSize,
  everyNthLine,
  gridLines,
  gridWalls,
  layerDepth,
  LAYERS,
} from "../grid-lines"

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

test("the layers go from the surface to the floor, closest at the surface", () => {
  const faces = Array.from({ length: LAYERS + 1 }, (_, i) => layerDepth(200, i))
  expect(faces[0]).toBe(0)
  expect(faces[LAYERS]).toBeCloseTo(200)
  const thick = faces.slice(1).map((face, i) => face - faces[i])
  expect(Math.min(...thick)).toBeGreaterThan(0)
  expect(Math.max(...thick)).toBeGreaterThan(2 * thick[0])
  expect(Math.max(...thick)).toBeGreaterThan(thick[LAYERS - 1])
})

test("the grid is cut where the sea goes on, not along land", () => {
  // The two columns in the west are shown; of the third, the north is land
  const depths = Array.from({ length: 12 }, (_, i) => (i === 10 ? NaN : 10))
  depths[2] = 30
  const { sides, posts } = gridWalls(grid, depths, (cell) => cell % 4 < 2)
  const cut = grid.lonEdges[2]
  const east = sides.filter(([a, b]) => a[0] === cut && b[0] === cut)
  expect(east.map(([a, b]) => [a[1], b[1]])).toEqual([
    [grid.latEdges[0], grid.latEdges[1]],
    [grid.latEdges[1], grid.latEdges[2]],
  ])
  // As deep as the cells round it: 10 and 30 m, then those and two of 10 m
  expect(east[0].map(([, , depth]) => depth)).toEqual([20, 15])
  // The model ends in the west, south and north
  expect(sides).toHaveLength(2 + 3 + 2 + 2)
  expect(new Set(posts.map(String)).size).toBe(posts.length)
})

test("cells that are all shown are not cut from each other", () => {
  const { sides } = gridWalls(grid, Array(12).fill(10), () => true)
  // Only round the outside of the model
  expect(sides).toHaveLength(2 * (3 + 4))
})
