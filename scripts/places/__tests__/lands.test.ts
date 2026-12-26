import { expect, test } from "vitest"

import {
  cellToLat,
  cellToLng,
  decodeRegions,
  encodeRegions,
} from "../../../lib/places/regions"
import { cellsOf, watersRound } from "../lands"
import type { LngLat } from "../water"

const [cols, rows, col0, row0] = [300, 200, 41000, 91000]
/** West of column 100 is one water, 100 to 219 is land, then another */
const cells = new Uint16Array(cols * rows).map((_, i) =>
  i % cols < 100 ? 1 : i % cols < 220 ? 0 : 2
)
const regions = ["west", "east"].map((id) => ({ id, name: id }))
const grid = decodeRegions(
  encodeRegions({ col0, row0, cols, rows, attribution: "", regions }, cells)
    .buffer as ArrayBuffer
)
const at = (col: number, row: number): LngLat => [
  cellToLng(col0 + col + 0.5),
  cellToLat(row0 + row + 0.5),
]
const round = (...shore: LngLat[]) => watersRound(grid, cellsOf(grid), shore)

test("a town has the waters it looks out on, if it is by the sea", () => {
  expect(round(at(120, 100))).toEqual(["west"])
  // 6 km from both
  expect(round(at(160, 100))).toEqual([])
})

test("an island has those along its shore, the longest first", () => {
  const island = [at(100, 50), at(219, 90), at(219, 120), at(100, 150)]
  expect(round(...island, island[0])).toEqual(["west", "east"])
})
