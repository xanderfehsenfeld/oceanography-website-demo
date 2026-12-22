import { describe, expect, it } from "vitest"

import {
  bracket,
  cellValue,
  frameUrl,
  interpolateAt,
  type ForecastManifest,
} from "../forecast"
import { nights, sunTimes } from "../sun"

const HOURLY = Array.from({ length: 73 }, (_, h) => h)
const FOUR_HOURLY = Array.from({ length: 19 }, (_, i) => i * 4)

describe("bracket", () => {
  it("lands on a step exactly, with nothing to blend", () => {
    expect(bracket(HOURLY, 5)).toEqual({ step: 5, next: 5, blend: 0 })
    expect(bracket(FOUR_HOURLY, 8)).toEqual({ step: 2, next: 2, blend: 0 })
  })

  it("blends between frames four hours apart", () => {
    expect(bracket(FOUR_HOURLY, 9)).toEqual({ step: 2, next: 3, blend: 0.25 })
    expect(bracket(FOUR_HOURLY, 11.5).blend).toBeCloseTo(0.875)
  })

  it("holds the first and last frames outside the forecast", () => {
    expect(bracket(FOUR_HOURLY, -3)).toEqual({ step: 0, next: 0, blend: 0 })
    expect(bracket(FOUR_HOURLY, 80)).toEqual({ step: 18, next: 18, blend: 0 })
  })
})

describe("interpolateAt", () => {
  it("is linear between steps and NaN where a step is missing", () => {
    expect(interpolateAt([0, 4, 8], [1, 3, null], 2)).toBe(2)
    expect(interpolateAt([0, 4, 8], [1, 3, null], 6)).toBeNaN()
  })
})

describe("frameUrl", () => {
  it("fills the manifest's pattern, with two-digit steps", () => {
    const manifest = {
      date: "2026-12-21",
      path: "{region}/{var}/{level}/{step}.bin.gz",
    } as ForecastManifest
    expect(
      frameUrl(manifest, { region: "wgh", variable: "ARAG", level: "bottom", step: 3 })
    ).toMatch(/\/forecast\/2026-12-21\/wgh\/ARAG\/bottom\/03\.bin\.gz$/)
  })
})

describe("cellValue", () => {
  it("decodes one byte with the encoding, and 255 as no data", () => {
    const enc = { min: 0, max: 254, scale: "linear" as const }
    const bytes = Uint8Array.from([0, 127, 255])
    expect(cellValue(bytes, enc, 1)).toBe(127)
    expect(cellValue(bytes, enc, 2)).toBeNaN()
  })
})

describe("sun", () => {
  it("puts Seattle's winter-solstice sunrise and sunset near the almanac's", () => {
    // 2026-12-21 in Seattle: sunrise ~07:55, sunset ~16:20 PST
    const [rise, set] = sunTimes(Date.UTC(2026, 11, 21, 12), 47.6, -122.34)!
    expect(Math.abs(rise - Date.UTC(2026, 11, 21, 15, 55))).toBeLessThan(10 * 60_000)
    expect(Math.abs(set - Date.UTC(2026, 11, 22, 0, 20))).toBeLessThan(10 * 60_000)
  })

  it("finds the nights within a three-day forecast, clipped to it", () => {
    const from = Date.UTC(2026, 11, 21)
    const to = from + 72 * 3_600_000
    const spans = nights(from, to, 47.6, -122.34)
    // It starts at 4 PM PST, just before sunset, and ends at 4 PM three
    // days later: three whole nights
    expect(spans.length).toBe(3)
    expect(spans[0][0] - from).toBeLessThan(30 * 60_000)
    for (const [a, b] of spans) {
      expect(b).toBeGreaterThan(a)
      expect(a).toBeGreaterThanOrEqual(from)
      expect(b).toBeLessThanOrEqual(to)
    }
  })
})
