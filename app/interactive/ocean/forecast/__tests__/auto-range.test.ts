import { describe, expect, it } from "vitest"

import { NO_DATA } from "@/lib/ocean/encoding"
import { buildGrid } from "@/lib/ocean/grid"

import { playRange } from "../auto-range"

// 10 x 10 cells, 1 degree apart
const n = 10
const grid = buildGrid({
  lat: Array.from({ length: n }, (_, i) => i),
  lon: Array.from({ length: n }, (_, i) => i),
  rowStart: 0,
  colStart: 0,
  nativeShape: [n, n],
  regions: [],
} as never)
// bytes 0..254 stand for 0..254
const encoding = { min: 0, max: 254, scale: "linear" as const }
const frame = (value: (row: number, col: number) => number) =>
  Uint8Array.from({ length: n * n }, (_, i) => value(Math.floor(i / n), i % n))
const all = { south: -0.5, north: 9.5, west: -0.5, east: 9.5 }

describe("playRange", () => {
  it("spans the values of every frame, not only the first", () => {
    const early = frame(() => 10)
    const late = frame(() => 50)
    expect(playRange([early], encoding, grid, all)).toBeNull()
    expect(playRange([early, late], encoding, grid, all)).toEqual([10, 50])
  })

  it("counts only the water in view", () => {
    // the west half 20, the east half 200, a land column at 0
    const f = frame((_, c) => (c === 0 ? NO_DATA : c < 5 ? 20 : 200))
    const west = { south: -0.5, north: 9.5, west: -0.5, east: 4.4 }
    const f2 = frame((_, c) => (c === 0 ? NO_DATA : c < 5 ? 30 : 200))
    expect(playRange([f, f2], encoding, grid, west)).toEqual([20, 30])
  })

  it("leaves out the few odd cells at either end", () => {
    // one cell in a hundred far off
    const f = frame((r, c) => (r === 0 && c === 0 ? 250 : 40 + r))
    expect(playRange([f], encoding, grid, all)).toEqual([40, 49])
  })
})
