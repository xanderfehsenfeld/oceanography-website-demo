import { describe, expect, test } from "vitest"

import { patches, simplify, traceOutlines, type Point } from "../outlines"

const grid = (...rows: string[]) => ({
  cells: Uint16Array.from(rows.join(""), Number),
  cols: rows[0].length,
  rows: rows.length,
})
const trace = (...rows: string[]) => {
  const g = grid(...rows)
  return traceOutlines(g.cells, g.cols, g.rows, () => 1)
}
const area = (ring: Point[]) =>
  Math.abs(
    ring.reduce((sum, [ax, ay], i) => {
      const [bx, by] = ring[(i + 1) % ring.length]
      return sum + (ax * by - bx * ay) / 2
    }, 0)
  )

test("cells that only touch at a corner are two patches", () => {
  const { cells, cols } = grid("10", "01")
  expect(patches(cells, cols).sizes).toEqual([0, 1, 1])
})

test("leaves out points on the way", () => {
  expect(
    simplify(
      [
        [0, 0],
        [5, 0.5],
        [10, 0],
      ],
      1
    )
  ).toEqual([
    [0, 0],
    [10, 0],
  ])
})

describe("traceOutlines", () => {
  /** 40 x 40 cells: hidden edges along land are only kept to 3 cells */
  const large = (valueAt: (c: number, r: number) => number) =>
    traceOutlines(
      Uint16Array.from({ length: 1600 }, (_, i) =>
        valueAt(i % 40, Math.floor(i / 40))
      ),
      40,
      40,
      () => 1
    )

  test("a slanting border becomes a straight one, shared by both sides", () => {
    const { shapes, borders } = large((c, r) => (c + r < 45 ? 1 : 2))
    expect(shapes.map(({ value }) => value)).toEqual([1, 2])
    expect(borders).toHaveLength(1)
    expect(borders[0].between).toEqual([1, 2])
    // Not a staircase of 70 corners
    expect(borders[0].line.length).toBeLessThan(12)
    // Nothing between them and nothing twice
    const total = shapes.reduce((sum, { rings }) => sum + area(rings[0]), 0)
    expect(total).toBeCloseTo(1600, 5)
  })

  test("an island is a hole in the water round it", () => {
    const isIsland = (c: number, r: number) =>
      c >= 10 && c < 30 && r >= 10 && r < 20
    const { shapes } = large((c, r) => (isIsland(c, r) ? 0 : 1))
    expect(shapes).toHaveLength(1)
    expect(shapes[0].rings.map(area)).toEqual([1600, 200])
  })

  test("a water inside another fills its hole exactly", () => {
    const { shapes, borders } = trace(
      "1111111",
      "1122211",
      "1222221",
      "1122211",
      "1111111"
    )
    const [outer, inner] = shapes
    expect(borders).toHaveLength(1)
    expect(area(outer.rings[1])).toBeCloseTo(area(inner.rings[0]), 5)
  })
})
