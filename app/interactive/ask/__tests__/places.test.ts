import { describe, expect, test, vi } from "vitest"

import { buildGrid } from "@/lib/ocean/grid"

import { placeFinder } from "../places"
import { weightsRound } from "../reach"
import type { River } from "../scenes"
import type { OceanWaters } from "../waters"

vi.mock("@/lib/places/regions", () => ({
  // West of 122.35 W is the bay
  regionAt: (_: unknown, lng: number) => ({
    id: lng < -122.35 ? "bay" : "sea",
  }),
}))

const named = [
  { id: "elliott", name: "Elliott Bay", cells: 1 },
  { id: "deep", name: "Deep Bay", cells: 1 },
]
const waters = {
  byId: new Map(named.map((water) => [water.id, water])),
  grid: { regions: [] },
} as unknown as OceanWaters

describe("the places an answer names", () => {
  const duwamish: River = ["Duwamish River (Green River)", 47.6, -122.4]
  const find = placeFinder(waters, [duwamish])
  const placesIn = (text: string) =>
    find(text).flatMap(({ text, place }) => (place ? [{ text, ...place }] : []))

  test("are waters, and rivers by either name", () => {
    expect(placesIn("The Duwamish River enters Elliott Bay.")).toEqual([
      { text: "Duwamish River", waters: [], rivers: [duwamish] },
      { text: "Elliott Bay", waters: ["elliott"], rivers: [] },
    ])
    expect(placesIn("Green River")).toHaveLength(1)
  })

  test("have a capital, and leave the text as it was", () => {
    const text = "In a deep bay, or Deep Bay; not Deep Bayou."
    expect(placesIn(text).map(({ text }) => text)).toEqual(["Deep Bay"])
    expect(
      find(text)
        .map((piece) => piece.text)
        .join("")
    ).toBe(text)
  })
})

test("a field is shown in its waters, fades out, and does not cross land", () => {
  // A row of water 0.7 km a cell; the second row is cut off by land
  const cols = 40
  const grid = buildGrid({
    lat: [47.6, 47.61, 47.62],
    lon: Array.from({ length: cols }, (_, c) => -122.4 + c * 0.01),
    rowStart: 0,
    colStart: 0,
    nativeShape: [3, cols],
    regions: [],
  } as never)
  const values = new Float32Array(3 * cols).fill(1)
  values.fill(NaN, cols, 2 * cols)
  const weights = weightsRound(
    grid,
    values,
    waters,
    ["bay"],
    { lat: 47.6, lng: -122.375, km: 0.8 },
    6
  )
  expect(weights[2]).toBe(1)
  // 4.5 km past the bay: part of it
  expect(weights[10]).toBeGreaterThan(0)
  expect(weights[10]).toBeLessThan(1)
  expect(weights[20]).toBe(0)
  // The shore beside it too, but not the water beyond the land
  expect(weights[cols + 2]).toBe(1)
  expect(weights[2 * cols + 2]).toBe(0)
})
