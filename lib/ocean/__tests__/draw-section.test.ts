import { describe, expect, it } from "vitest"

import {
  bearingFacing,
  kmAlong,
  layOutSection,
  leftToRight,
  sampleSection,
  SECTION_LAYERS,
  sectionRange,
  type LinePoint,
} from "../draw-section"
import { buildGrid } from "../grid"

// Five rows and six columns of water 100 m deep, land in the last column
const grid = buildGrid({
  lat: [47, 47.1, 47.2, 47.3, 47.4],
  lon: [-125, -124.9, -124.8, -124.7, -124.6, -124.5],
} as Parameters<typeof buildGrid>[0])
const depth = Float32Array.from({ length: 30 }, (_, i) =>
  i % 6 === 5 ? NaN : 100
)
const LEVELS = ["surface", "50", "200", "bottom"]
const LINE: LinePoint[] = [
  [47.2, -125],
  [47.2, -124.5],
]
const ENCODING = { min: 0, max: 254, scale: "linear" as const }
const frame = (value: number) =>
  Uint8Array.from(depth, (d) => (d === d ? value : 255))

describe("layOutSection", () => {
  it("has the true sea floor along the line, and none on land", () => {
    const section = layOutSection(grid, depth, LEVELS, LINE)!
    expect(section.seabed[0]).toBeCloseTo(100)
    expect(section.seabed.at(-1)).toBe(0)
    expect(section.km.at(-1)).toBeCloseTo(kmAlong(LINE)[1])
    // Layers go from the floor up to the surface
    expect(section.depths[0]).toBeCloseTo(100)
    expect(section.depths[SECTION_LAYERS - 1]).toBe(0)
  })

  it("leaves out published depths that are below the sea floor", () => {
    const section = layOutSection(grid, depth, LEVELS, LINE)!
    expect(section.levels).toEqual(["surface", "50", "bottom"])
  })

  it("is null for a line on land, a point, and one corner", () => {
    const onLand: LinePoint[] = [
      [47, -124.5],
      [47.4, -124.5],
    ]
    expect(layOutSection(grid, depth, LEVELS, onLand)).toBeNull()
    expect(layOutSection(grid, depth, LEVELS, [LINE[0], LINE[0]])).toBeNull()
    expect(layOutSection(grid, depth, LEVELS, [LINE[0]])).toBeNull()
  })
})

describe("sampleSection", () => {
  const section = layOutSection(grid, depth, LEVELS, LINE)!
  const values = sampleSection(
    section,
    [frame(10), frame(20), frame(40)],
    ENCODING
  )

  it("joins the published depths by straight lines", () => {
    for (let k = 0; k < SECTION_LAYERS; k++) {
      const d = section.depths[k]
      const expected = d <= 50 ? 10 + (d / 50) * 10 : 20 + ((d - 50) / 50) * 20
      expect(values[k]).toBeCloseTo(expected, 3)
    }
  })

  it("gives land the colours of the water beside it, and does not count it", () => {
    expect(values.every(Number.isFinite)).toBe(true)
    expect(values.at(-1)).toBeCloseTo(10)
    const [lo, hi] = sectionRange(section, [values])!
    expect(lo).toBeGreaterThanOrEqual(10)
    expect(hi).toBeLessThanOrEqual(40)
  })
})

describe("facing the line", () => {
  it("looks north at a line from west to east", () => {
    expect(bearingFacing(LINE)).toBeCloseTo(0)
  })

  it("turns a line round rather than the map upside down", () => {
    const backwards = [...LINE].reverse()
    expect(leftToRight(backwards)).toEqual(LINE)
    expect(leftToRight(LINE)).toEqual(LINE)
  })
})
