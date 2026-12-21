import { readFileSync } from "fs"
import path from "path"

import { describe, expect, test } from "vitest"

import {
  decodeRegions,
  encodeRegions,
  latToCell,
  lngToCell,
  regionAt,
  type RegionGridHeader,
} from "../regions"

const LNG = -122.4
const LAT = 47.6
const col0 = Math.floor(lngToCell(LNG))
const row0 = Math.floor(latToCell(LAT))
/** The middle of a cell of the small grid below */
const lngOf = (col: number) => ((col0 + col + 0.5) / 2 ** 18) * 360 - 180
const latOf = (row: number) =>
  (Math.atan(Math.sinh(Math.PI * (1 - (2 * (row0 + row + 0.5)) / 2 ** 18))) *
    180) /
  Math.PI

describe("a small grid", () => {
  const header: RegionGridHeader = {
    col0,
    row0,
    cols: 300,
    rows: 2,
    attribution: "",
    regions: [
      { id: "a", name: "A" },
      { id: "b", name: "B" },
    ],
  }
  const cells = new Uint16Array(600)
  cells.fill(1, 0, 200) // row 0: 200 of A, then none
  cells.fill(2, 300 + 210, 600) // row 1: none, then B from 210
  const grid = decodeRegions(encodeRegions(header, cells).buffer as ArrayBuffer)
  const at = (col: number, row: number, near?: number) =>
    regionAt(grid, lngOf(col), latOf(row), near)?.name ?? null

  test("reads back what was written, runs over 127 cells included", () => {
    expect([at(0, 0, 0), at(199, 0, 0), at(200, 0, 0)]).toEqual([
      "A",
      "A",
      null,
    ])
    expect([at(209, 1, 0), at(210, 1, 0), at(299, 1, 0)]).toEqual([
      null,
      "B",
      "B",
    ])
  })

  test("a point just outside is in the nearest region", () => {
    expect(at(202, 0)).toBe("A")
    expect(at(207, 0)).toBe("B")
    expect(at(100, 1)).toBe("A")
    expect(at(280, 0, 0)).toBeNull()
  })

  test("nowhere, and off the grid", () => {
    expect(regionAt(grid, NaN, NaN)).toBeNull()
    expect(regionAt(grid, 10, 10)).toBeNull()
  })

  test("a file cut short is an error, not wrong names", () => {
    const bytes = encodeRegions(header, cells)
    expect(() =>
      decodeRegions(bytes.slice(0, -1).buffer as ArrayBuffer)
    ).toThrow()
  })
})

describe("water-regions.bin", () => {
  const file = readFileSync(
    path.join(process.cwd(), "public/data/water-regions.bin")
  )
  const grid = decodeRegions(new Uint8Array(file).buffer)
  const at = (lat: number, lng: number) => regionAt(grid, lng, lat)

  test.each([
    ["Seattle's waterfront", 47.605, -122.36, "Elliott Bay", "Main Basin"],
    ["off Shilshole", 47.7, -122.45, "Central Puget Sound", "Main Basin"],
    [
      "between Vashon and Des Moines",
      47.4,
      -122.37,
      "East Passage",
      "Main Basin",
    ],
    ["west of Vashon", 47.43, -122.53, "Colvos Passage", "Main Basin"],
    ["off Tacoma", 47.285, -122.45, "Commencement Bay", "Main Basin"],
    [
      "Tacoma Narrows Bridge",
      47.269,
      -122.551,
      "Tacoma Narrows",
      "South Sound",
    ],
    ["off Olympia", 47.09, -122.915, "Budd Inlet", "South Sound"],
    ["off Seabeck", 47.66, -122.85, "Hood Canal", "Hood Canal"],
    ["off Everett", 47.95, -122.3, "Possession Sound", "Whidbey Basin"],
    [
      "off Marrowstone Island",
      48.1,
      -122.66,
      "Admiralty Inlet",
      "Admiralty Inlet",
    ],
    // The points where the nearest place label gave the wrong name
    ["the strait's middle", 48.22, -123.6, "Strait of Juan de Fuca", undefined],
    [
      "north of Port Angeles",
      48.18,
      -123.4,
      "Strait of Juan de Fuca",
      undefined,
    ],
    ["off San Juan Island", 48.55, -123.22, "Haro Strait", undefined],
    ["off the Fraser", 49.1, -123.5, "Strait of Georgia", undefined],
  ])("%s", (_, lat, lng, name, basin) => {
    expect(at(lat, lng)).toMatchObject({ name })
    expect(at(lat, lng)?.basin).toBe(basin)
  })

  test("land and lakes have no region", () => {
    expect(at(47.8, -123.7)).toBeNull() // the Olympic Mountains
    expect(at(47.62, -122.25)).toBeNull() // Lake Washington
  })

  test("carries OpenStreetMap's credit, which its licence asks for", () => {
    expect(grid.attribution).toContain("OpenStreetMap")
  })
})
