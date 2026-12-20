import { existsSync, readFileSync } from "node:fs"
import path from "node:path"

import { rgb } from "d3"
import { describe, expect, it } from "vitest"

import {
  blockIndex,
  dayOfYearTime,
  describeDefinition,
  describeTrend,
  differenceField,
  formatDayOfYear,
  MONTH_STARTS,
  runningMean,
  startDay,
  startField,
  trendAt,
} from "../bloom"
import { gunzipIfNeeded } from "../bytes"
import { dateRamp, divergingEarlyLate, makeColorScale } from "../colormap"
import { NO_DATA } from "../encoding"
import type { BloomManifest, BloomStats, GridJson } from "../types"

const NO_BLOOM = 254
const MARKER = 1e30

describe("bloom dates", () => {
  it("names days of the year, leap years included", () => {
    expect(formatDayOfYear(1)).toBe("1 January")
    expect(formatDayOfYear(87, 2019)).toBe("28 March")
    expect(formatDayOfYear(87, 2020)).toBe("27 March")
    expect(formatDayOfYear(86.6, 2019, true)).toBe("28 Mar")
    expect(new Date(dayOfYearTime(2020, 61)).toISOString().slice(0, 10)).toBe(
      "2020-03-01"
    )
    MONTH_STARTS.forEach((day, m) =>
      expect(new Date(dayOfYearTime(2019, day)).getUTCMonth()).toBe(m)
    )
  })

  it("never turns a missing bloom or land into a date", () => {
    const bytes = Uint8Array.from([75, NO_BLOOM, NO_DATA, 1, 213])
    const field = startField(bytes, NO_BLOOM, MARKER)
    expect(field[0]).toBe(75)
    expect(field[1]).toBe(Math.fround(MARKER))
    expect(field[2]).toBeNaN()
    expect(Array.from(field.subarray(3))).toEqual([1, 213])
    expect(startDay(NO_BLOOM, NO_BLOOM)).toBeNull()
    expect(startDay(NO_DATA, NO_BLOOM)).toBeNull()
    expect(startDay(undefined, NO_BLOOM)).toBeNull()
    expect(startDay(90, NO_BLOOM)).toBe(90)
  })

  it("takes the difference from the usual day only where both exist", () => {
    const year = Uint8Array.from([80, 100, NO_BLOOM, 90, NO_DATA])
    const median = Uint8Array.from([90, 90, 90, NO_BLOOM, NO_DATA])
    const diff = differenceField(year, median, NO_BLOOM, MARKER)
    expect(diff[0]).toBe(-10) // earlier than usual
    expect(diff[1]).toBe(10)
    expect(diff[2]).toBe(Math.fround(MARKER))
    expect(diff[3]).toBe(Math.fround(MARKER))
    expect(diff[4]).toBeNaN()
  })

  it("smooths like the pipeline: centred, shrinking at the ends", () => {
    const out = runningMean([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 3)
    expect(Array.from(out.subarray(1, 9))).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect(out[0]).toBe(0.5)
    expect(out[9]).toBe(8.5)
    expect(runningMean([1, NaN, 3], 3)[1]).toBe(2)
  })

  it("finds a cell's block in the year-major block arrays", () => {
    const blocks = { blockSize: 8, rows: 138, cols: 71 }
    expect(blockIndex(0, 0, 0, blocks)).toBe(0)
    expect(blockIndex(7, 15, 0, blocks)).toBe(1)
    expect(blockIndex(8, 0, 0, blocks)).toBe(71)
    expect(blockIndex(1099, 563, 2, blocks)).toBe(3 * 138 * 71 - 1)
  })
})

describe("bloom wording", () => {
  it("states the definition from the pipeline's numbers", () => {
    const text = describeDefinition({
      smoothDays: 7,
      aboveMedian: 0.05,
      persistDays: 14,
      windowStart: [1, 1],
      windowEnd: [7, 31],
    })
    expect(text).toContain("between 1 January and 31 July")
    expect(text).toContain("7-day average")
    expect(text).toContain("more than 5% above")
    expect(text).toContain("at least 14 days in a row")
  })

  const trend = (slope: number, ci95: number) => ({
    n: 12,
    slope,
    ci95,
    intercept: 94,
    meanYear: 2018.5,
    distinguishable: Math.abs(slope) > ci95,
  })

  it("says a trend inside its own uncertainty is not distinguishable", () => {
    const text = describeTrend(trend(-0.185, 1.65))
    expect(text).toContain("about 1.9 days earlier per decade")
    expect(text).toContain("± 17 days")
    expect(text).toContain("only 12 years")
    expect(text).toContain("not distinguishable from no trend")
    expect(text).toContain("from 18 days earlier per decade")
    expect(text).toContain("to 15 days later per decade")
  })

  it("says so when a trend is distinguishable, and stays cautious", () => {
    const text = describeTrend(trend(1.43, 0.9))
    expect(text).toContain("about 14 days later per decade")
    expect(text).toContain("is distinguishable from no trend")
    expect(text).toContain("short record")
  })

  it("handles too few years", () => {
    const none = {
      n: 2,
      slope: null,
      ci95: null,
      intercept: null,
      meanYear: null,
      distinguishable: false,
    }
    expect(describeTrend(none)).toContain("too few")
    expect(trendAt(none, 2020)).toBeNaN()
    expect(trendAt(trend(2, 1), 2020.5)).toBe(98)
  })
})

describe("bloom colours", () => {
  // Relative luminance, to check order without relying on hue
  const luminance = (css: string) => {
    const { r, g, b } = rgb(css)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }

  it("gets steadily lighter from early to late", () => {
    const scale = makeColorScale(dateRamp(), [32, 152])
    let last = -1
    for (let i = 0; i <= 10; i++) {
      const l = luminance(scale.interpolate(i / 10))
      expect(l).toBeGreaterThan(last)
      last = l
    }
  })

  it("is lightest at 'as usual' and dark at both ends of the difference", () => {
    const ramp = divergingEarlyLate()
    expect(luminance(ramp(0.5))).toBeGreaterThan(220)
    expect(luminance(ramp(0))).toBeLessThan(90)
    expect(luminance(ramp(1))).toBeLessThan(140)
    // earlier is the purple side, later the orange side
    expect(rgb(ramp(0)).b).toBeGreaterThan(rgb(ramp(0)).r)
    expect(rgb(ramp(1)).r).toBeGreaterThan(rgb(ramp(1)).b)
  })
})

// Checks the browser's reading against the pipeline's own numbers, if the
// generated data is present.
const DATA = path.resolve(__dirname, "../../../public/data/ocean")
describe.skipIf(!existsSync(path.join(DATA, "bloom/manifest.json")))(
  "generated bloom data",
  () => {
    const read = <T>(name: string): T =>
      JSON.parse(readFileSync(path.join(DATA, name), "utf8"))
    const bytesOf = (name: string) =>
      gunzipIfNeeded(new Uint8Array(readFileSync(path.join(DATA, name))))

    it("has frames whose whole-map median is the pipeline's", async () => {
      const manifest = read<BloomManifest>("bloom/manifest.json")
      const stats = read<BloomStats>("bloom/regions.json")
      const grid = read<GridJson>("grid.json")
      const cells = grid.lat.length * grid.lon.length
      const y = manifest.years.indexOf(2019)
      const bytes = await bytesOf(`bloom/${manifest.start.files[y]}`)
      expect(bytes.length).toBe(cells)

      const days: number[] = []
      let water = 0
      for (const b of bytes) {
        if (b === NO_DATA) continue
        water++
        const day = startDay(b, manifest.noBloom)
        if (day !== null) days.push(day)
      }
      days.sort((a, b) => a - b)
      const all = stats.regions.all
      expect(water).toBe(all.cells)
      expect(days.length).toBe(all.found[y])
      const mid = (days.length - 1) / 2
      const median = (days[Math.floor(mid)] + days[Math.ceil(mid)]) / 2
      expect(median).toBeCloseTo(all.median[y]!, 4)
      // no start is never day 0, and every day is inside the search window
      expect(days[0]).toBeGreaterThanOrEqual(1)
      expect(days[days.length - 1]).toBeLessThanOrEqual(213)
      expect(1 - days.length / water).toBeCloseTo(
        manifest.noBloomFraction[y],
        4
      )
    })

    it("has block files of the size the manifest describes", async () => {
      const manifest = read<BloomManifest>("bloom/manifest.json")
      const { rows, cols } = manifest.blocks
      const n = manifest.years.length * rows * cols
      expect((await bytesOf(`bloom/${manifest.blocks.start}`)).length).toBe(n)
      expect((await bytesOf(`bloom/${manifest.blocks.threshold}`)).length).toBe(
        n * 4
      )
    })
  }
)
