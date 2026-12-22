import { describe, expect, test } from "vitest"

import type { LandMask } from "@/app/interactive/landMask"

import { reachableByWater } from "../waterReach"

/** A mask from rows of "." (water) and "#" (land), at cell 0, 0 */
function maskOf(rows: string[]): LandMask {
  const cols = rows[0].length
  const stride = (cols + 7) >> 3
  const bits = new Uint8Array(stride * rows.length)
  rows.forEach((row, r) =>
    [...row].forEach((cell, c) => {
      if (cell === "#") bits[r * stride + (c >> 3)] |= 1 << (c & 7)
    })
  )
  return { col0: 0, row0: 0, cols, rows: rows.length, bits }
}

// A peninsula from the top down to row 14: water joins its two sides only
// below it
const PENINSULA = maskOf(
  Array.from({ length: 21 }, (_, r) =>
    r < 15 ? "..........#.........." : "....................."
  )
)
const LEFT = { id: 1, x: 7.5, y: 5.5 }
const RIGHT = { id: 2, x: 13.5, y: 5.5 }

describe("reachableByWater", () => {
  test("leaves out the drifters across a peninsula", () => {
    // From the left side, in a ring that stops short of the peninsula's end
    const ids = reachableByWater(PENINSULA, 6.5, 5.5, 7, [LEFT, RIGHT])
    expect([...(ids ?? [])]).toEqual([1])
  })

  test("takes them when the ring reaches round its end", () => {
    const ids = reachableByWater(PENINSULA, 6.5, 12.5, 9, [LEFT, RIGHT])
    expect([...(ids ?? [])].sort()).toEqual([1, 2])
  })

  test("starts from the nearest water when the pointer is on land", () => {
    const ids = reachableByWater(PENINSULA, 10.2, 5.5, 3, [
      { id: 1, x: 9.5, y: 5.5 },
      { id: 2, x: 11.5, y: 5.5 },
    ])
    expect(ids?.size).toBe(1)
  })

  test("from land, starts beside the nearest drifter and not in a lake", () => {
    // A lake right by the pointer, the sea further off
    const mask = maskOf([
      "###########",
      "#..########",
      "#..#####...",
      "########...",
      "###########",
    ])
    const ids = reachableByWater(mask, 4.5, 2.5, 6, [{ id: 7, x: 9.5, y: 2.5 }])
    expect([...(ids ?? [])]).toEqual([7])
  })

  test("counts a drifter just onto the land", () => {
    const ids = reachableByWater(PENINSULA, 6.5, 5.5, 7, [
      { id: 1, x: 10.5, y: 5.5 },
    ])
    expect([...(ids ?? [])]).toEqual([1])
  })

  test("is null where the ring holds no water", () => {
    const land = maskOf(Array.from({ length: 9 }, () => "#########"))
    expect(reachableByWater(land, 4.5, 4.5, 3, [])).toBeNull()
  })
})
