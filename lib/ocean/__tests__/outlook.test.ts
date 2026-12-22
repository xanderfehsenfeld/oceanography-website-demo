import { describe, expect, it } from "vitest"

import { buildGrid } from "../grid"
import {
  blockFootprint,
  calendarDay,
  classify,
  footprintMean,
  footprintSeries,
  percentileRank,
  quantile,
  rankAgainst,
  shareBelow,
  viewFootprint,
  windowSample,
} from "../outlook"

const DAY = 86_400_000
const utc = (y: number, m: number, d: number) => Date.UTC(y, m - 1, d)

describe("calendarDay", () => {
  it("counts from 1 January, without 29 February", () => {
    expect(calendarDay(utc(2023, 1, 1))).toBe(0)
    expect(calendarDay(utc(2023, 12, 31))).toBe(364)
    expect(calendarDay(utc(2024, 2, 29))).toBe(calendarDay(utc(2024, 2, 28)))
    expect(calendarDay(utc(2024, 3, 1))).toBe(calendarDay(utc(2023, 3, 1)))
  })
})

describe("windowSample", () => {
  it("takes the days within the window of the date, in every year, across the new year", () => {
    // Two years of daily values equal to their calendar day
    const start = utc(2013, 1, 1)
    const series = Array.from({ length: 730 }, (_, i) =>
      calendarDay(start + i * DAY)
    )
    const sample = windowSample(
      series,
      start,
      1,
      calendarDay(utc(2020, 1, 3)),
      5
    )
    // 29 Dec .. 8 Jan (calendar days 362..7)
    expect(new Set(sample)).toEqual(
      new Set([362, 363, 364, 0, 1, 2, 3, 4, 5, 6, 7])
    )
    expect(sample).toEqual([...sample].sort((a, b) => a - b))
  })

  it("follows the spacing of the series and leaves out missing days", () => {
    const start = utc(2013, 1, 1)
    const series = [1, NaN, 3, 4]
    // days 0, 2, 4 and 6: the third is the last within 4 days
    expect(windowSample(series, start, 2, 0, 4)).toEqual([1, 3])
  })
})

describe("ranks and classes", () => {
  const sorted = Array.from({ length: 100 }, (_, i) => i + 1) // 1..100

  it("ranks with ties counted as half", () => {
    expect(percentileRank(sorted, 50.5)).toBe(50)
    expect(percentileRank([1, 2, 2, 3], 2)).toBe(50)
  })

  it("interpolates percentiles", () => {
    expect(quantile(sorted, 0)).toBe(1)
    expect(quantile(sorted, 100)).toBe(100)
    expect(quantile(sorted, 50)).toBeCloseTo(50.5)
  })

  it("classes by the 10/25/75/90th percentiles and the record", () => {
    expect(classify(sorted, 50)).toBe("typical")
    expect(classify(sorted, 20)).toBe("low")
    expect(classify(sorted, 80)).toBe("high")
    expect(classify(sorted, 5)).toBe("unusually-low")
    expect(classify(sorted, 95)).toBe("unusually-high")
    expect(classify(sorted, 0)).toBe("record-low")
    expect(classify(sorted, 101)).toBe("record-high")
  })

  it("needs a sample of 30 or more", () => {
    expect(rankAgainst(sorted.slice(0, 29), 5)).toBeNull()
    const r = rankAgainst(sorted, 95)!
    expect(r.usual[2]).toBeCloseTo(50.5)
    expect(r.record).toEqual([1, 100])
  })
})

describe("footprints", () => {
  // 4 x 4 cells, 1 degree apart; the last column is land
  const grid = buildGrid({
    lat: [0, 1, 2, 3],
    lon: [0, 1, 2, 3],
    rowStart: 0,
    colStart: 0,
    nativeShape: [4, 4],
    regions: [],
  } as never)
  const field = Float32Array.from({ length: 16 }, (_, i) =>
    i % 4 === 3 ? NaN : i
  )

  it("weights each block by its water in view, and averages all of a block's water", () => {
    // View: rows 0-1, cols 0-1: one block of 2 x 2, all water
    const view = viewFootprint(
      grid,
      field,
      { south: -0.5, north: 1.5, west: -0.5, east: 1.5 },
      2
    )
    expect([...view.blocks]).toEqual([[0, 4]])
    expect(view.cells).toEqual([0, 1, 4, 5])
    expect(footprintMean(grid, field, view)).toBe((0 + 1 + 4 + 5) / 4)

    // A view touching the second block's water column only still counts
    // all of that block's water
    const wide = viewFootprint(
      grid,
      field,
      { south: -0.5, north: 0.5, west: 1.5, east: 3.5 },
      2
    )
    expect([...wide.blocks]).toEqual([[1, 1]])
    expect(footprintMean(grid, field, wide)).toBe((2 + 6) / 2)
  })

  it("takes a pin's whole block", () => {
    const pin = blockFootprint(grid, field, 3, 2, 2)
    expect(pin.cells).toEqual([10, 14])
    expect(footprintMean(grid, field, pin)).toBe(12)
  })

  it("averages block series with the same weights", () => {
    const blocks = Float32Array.from([1, 2, 3, NaN, 10, 20]) // 3 blocks x 2 days
    const fp = {
      size: 2,
      blocks: new Map([
        [0, 1],
        [1, 3],
        [2, 1],
      ]),
      cells: [],
    }
    const out = footprintSeries(blocks, 2, fp)
    expect(out[0]).toBeCloseTo((1 + 9 + 10) / 5)
    expect(out[1]).toBeCloseTo((2 + 20) / 2)
  })

  it("shares water below a threshold by area", () => {
    const share = shareBelow(grid, field, [0, 1, 2], 1.5)
    expect(share).toBeGreaterThan(0.6)
    expect(share).toBeLessThan(0.7)
  })
})
