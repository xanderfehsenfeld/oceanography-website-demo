import { describe, expect, it } from "vitest"

import { buildGrid } from "../grid"
import {
  exaggerationAt,
  heightAt,
  heightSurface,
  NO_HEIGHT,
  rimOf,
  shownOnSurface,
  wallMesh,
  type Ring,
} from "../height-surface"

const N = 40
const grid = buildGrid({
  lat: Array.from({ length: N }, (_, i) => 47 + i * 0.01),
  lon: Array.from({ length: N }, (_, i) => -123 + i * 0.01),
  rowStart: 0,
  colStart: 0,
  nativeShape: [N, N],
  regions: [],
})
/** Sea in the west half, land in the east */
const field = (value: (row: number, col: number) => number) =>
  Float32Array.from({ length: N * N }, (_, i) =>
    i % N < N / 2 ? value(Math.floor(i / N), i % N) : NaN
  )

describe("shownOnSurface", () => {
  it("fades over the water, and not towards the shore", () => {
    const values = field(() => 1)
    // All of the south, less and less of it, and none of the north
    const within = Float32Array.from({ length: N * N }, (_, i) =>
      i % N < N / 2 ? Math.min(1, Math.max(0, 2 - Math.floor(i / N) / 12)) : 0
    )
    const shown = shownOnSurface(grid, values, within)
    const { mesh } = heightSurface(grid, values)
    const at = (row: number, col: number) => shown[row * mesh.cols + col]
    expect(at(1, 2)).toBeCloseTo(1, 5)
    // The last column of water: the land beside it takes nothing away
    expect(at(1, N / 4 - 1)).toBeCloseTo(1, 5)
    expect(at(9, 2)).toBeCloseTo(0.5, 1)
    expect(at(18, 2)).toBeCloseTo(0, 5)
    expect(at(1, mesh.cols - 1)).toBe(0)
    expect(shownOnSurface(grid, values, within)).toBe(shown)
  })
})

describe("heightSurface", () => {
  it("keeps level water level, up to the shore and a little past it", () => {
    const s = heightSurface(
      grid,
      field(() => 1.5)
    )
    for (const h of s.heights)
      if (h !== NO_HEIGHT) expect(h).toBeCloseTo(1.5, 5)
    expect(heightAt(grid, s, -122.9, 47.2)).toBeCloseTo(1.5, 5)
    expect(heightAt(grid, s, -122.79, 47.2)).toBeCloseTo(1.5, 5)
    expect(heightAt(grid, s, -122.65, 47.2)).toBeNaN()
    expect(heightAt(grid, s, -130, 47.2)).toBeNaN()
  })

  it("smooths the 3 cm steps of the encoding out of a slope", () => {
    const step = 8 / 254
    const s = heightSurface(
      grid,
      field((row) => Math.round((row * 0.004) / step) * step)
    )
    const column = Array.from(
      { length: s.mesh.rows },
      (_, r) => s.heights[r * s.mesh.cols + 4]
    ).slice(3, -3)
    const rises = column.slice(1).map((h, i) => h - column[i])
    expect(Math.max(...rises)).toBeLessThan(step * 0.6)
    expect(Math.min(...rises)).toBeGreaterThanOrEqual(-1e-6)
  })

  it("has one mesh for every step, of triangles in the water only", () => {
    const a = heightSurface(
      grid,
      field(() => 0)
    )
    const b = heightSurface(
      grid,
      field(() => 1)
    )
    expect(b.mesh).toBe(a.mesh)
    expect(a.mesh.indices.length).toBeGreaterThan(0)
    for (const i of a.mesh.indices) expect(a.heights[i]).not.toBe(NO_HEIGHT)
  })
})

describe("wallMesh", () => {
  const surface = heightSurface(
    grid,
    field(() => 1)
  )
  const walls = (ring: Ring, box?: Parameters<typeof wallMesh>[3]) =>
    wallMesh([ring], grid, surface, box).indices.length / 6

  it("stands a wall along each side, where there is water", () => {
    expect(
      walls([
        [-122.95, 47.1],
        [-122.9, 47.15],
        [-122.95, 47.2],
        [-122.95, 47.1],
      ])
    ).toBe(3)
    expect(
      walls([
        [-122.66, 47.1],
        [-122.64, 47.15],
      ])
    ).toBe(0)
  })

  it("leaves out the cuts of the tile and the seams of the ocean", () => {
    const box = { west: -122.95, east: -122.85, south: 47.1, north: 47.2 }
    expect(
      walls(
        [
          // up the tile's west edge, a shore, a seam, a shore
          [-122.95, 47.12],
          [-122.95, 47.18],
          [-122.92, 47.17],
          [-122.92, 47.13],
          [-122.95, 47.12],
        ],
        box
      )
    ).toBe(2)
  })

  it("closes the outside of the model", () => {
    expect(rimOf(grid, surface).indices.length).toBeGreaterThan(0)
  })
})

it("draws heights half as tall for each zoom closer", () => {
  expect(exaggerationAt(8)).toBeCloseTo(exaggerationAt(7) / 2)
})
