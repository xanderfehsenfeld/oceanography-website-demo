import { describe, expect, it } from "vitest"

import { formatArea, monthIndex, monthKey, splitByYear } from "../months"

describe("months", () => {
  it("converts between month indexes and YYYY-MM", () => {
    expect(monthKey(2014, 0)).toBe("2014-01")
    expect(monthKey(2014, 20)).toBe("2015-09")
    expect(monthIndex("2015-09", 2014, 132)).toBe(20)
    expect(monthIndex(monthKey(2014, 131), 2014, 132)).toBe(131)
  })

  it("refuses months outside the data and malformed text", () => {
    for (const key of ["2013-12", "2025-01", "2015-13", "2015-00", "x", null])
      expect(monthIndex(key, 2014, 132)).toBeNull()
  })

  it("splits a series into years, padding an unfinished one", () => {
    const years = splitByYear(
      Array.from({ length: 14 }, (_, i) => i),
      2014
    )
    expect(years.map((y) => y.year)).toEqual([2014, 2015])
    expect(Array.from(years[0].values)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11,
    ])
    expect(years[1].values[1]).toBe(13)
    expect(years[1].values[2]).toBeNaN()
  })

  it("formats areas", () => {
    expect(formatArea(10949.3, "metric")).toBe("10,949 km²")
    // 10949.3 / 1.609344²
    expect(formatArea(10949.3, "imperial")).toBe("4,228 mi²")
  })
})
