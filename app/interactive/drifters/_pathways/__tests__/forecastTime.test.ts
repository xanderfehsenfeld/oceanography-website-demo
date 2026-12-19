import { describe, expect, test } from "vitest"

import { formatDuration, hoursPerFrame, parseForecastTime } from "../forecastTime"

describe("parseForecastTime", () => {
  test("parses the Intl medium/short en-US format", () => {
    expect(parseForecastTime("Aug 1, 2026, 5:00 PM")).toBe(
      Date.UTC(2026, 7, 1, 17, 0)
    )
    expect(parseForecastTime("Aug 2, 2026, 12:06 AM")).toBe(
      Date.UTC(2026, 7, 2, 0, 6)
    )
    expect(parseForecastTime("Dec 31, 2026, 12:30 PM")).toBe(
      Date.UTC(2026, 11, 31, 12, 30)
    )
  })

  test("accepts the narrow no-break space newer ICU emits before AM/PM", () => {
    expect(parseForecastTime("Aug 1, 2026, 5:00 PM")).toBe(
      Date.UTC(2026, 7, 1, 17, 0)
    )
  })

  test("matches what fetchData actually formats in this runtime", () => {
    const date = new Date(Date.UTC(2026, 7, 1, 22, 30))
    const label = new Intl.DateTimeFormat("en-US", {
      timeStyle: "short",
      dateStyle: "medium",
      timeZone: "UTC",
    }).format(date)
    expect(parseForecastTime(label)).toBe(date.getTime())
  })

  test("returns null for unrecognised input", () => {
    expect(parseForecastTime("")).toBeNull()
    expect(parseForecastTime("08/01/2026 - 05PM PDT")).toBeNull()
  })
})

describe("hoursPerFrame", () => {
  test("divides the span evenly across frames", () => {
    expect(
      hoursPerFrame(["Aug 1, 2026, 5:00 PM", "x", "x", "Aug 1, 2026, 8:00 PM"])
    ).toBe(1)
  })

  test("is null when it cannot be determined", () => {
    expect(hoursPerFrame([])).toBeNull()
    expect(hoursPerFrame(["Aug 1, 2026, 5:00 PM"])).toBeNull()
    expect(hoursPerFrame(["bad", "worse"])).toBeNull()
  })
})

describe("formatDuration", () => {
  test.each([
    [0, "0 min"],
    [0.5, "30 min"],
    [1, "1 hour"],
    [6, "6 hours"],
    [24, "1 day"],
    [30, "1 day 6 hours"],
    [72, "3 days"],
  ])("%s hours -> %s", (hours, expected) => {
    expect(formatDuration(hours)).toBe(expected)
  })
})
