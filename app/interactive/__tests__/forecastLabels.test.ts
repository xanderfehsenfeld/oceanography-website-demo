import { describe, expect, test } from "vitest"

import { interpolateTimes, parseForecastLabel } from "@/app/interactive/fetchData"

describe("parseForecastLabel", () => {
  test("reads winter labels as Pacific Standard Time", () => {
    expect(parseForecastLabel("12/20/2026 - 04PM PST").toISOString()).toBe(
      "2026-12-21T00:00:00.000Z"
    )
  })

  test("reads summer labels as Pacific Daylight Time", () => {
    expect(parseForecastLabel("06/22/2026 - 05PM PDT").toISOString()).toBe(
      "2026-06-23T00:00:00.000Z"
    )
  })

  test("reads midnight and noon", () => {
    expect(parseForecastLabel("12/21/2026 - 12AM PST").toISOString()).toBe(
      "2026-12-21T08:00:00.000Z"
    )
    expect(parseForecastLabel("12/21/2026 - 12PM PST").toISOString()).toBe(
      "2026-12-21T20:00:00.000Z"
    )
  })

  test("works out the zone when the label has none", () => {
    expect(parseForecastLabel("07/01/2026 - 09AM").toISOString()).toBe(
      "2026-07-01T16:00:00.000Z"
    )
    expect(parseForecastLabel("01/01/2026 - 09AM").toISOString()).toBe(
      "2026-01-01T17:00:00.000Z"
    )
  })
})

describe("interpolateTimes", () => {
  // The labels must not depend on where the visitor is
  test.each(["America/Los_Angeles", "America/New_York", "UTC", "Asia/Tokyo"])(
    "shows Pacific time to a visitor in %s",
    async (zone) => {
      const original = process.env.TZ
      process.env.TZ = zone
      try {
        const times = interpolateTimes([
          "12/20/2026 - 04PM PST",
          "12/20/2026 - 05PM PST",
        ])
        expect(times[0].replace(/\s/g, " ")).toBe("Dec 20, 2026, 4:00 PM")
        expect(times.at(-1)!.replace(/\s/g, " ")).toBe("Dec 20, 2026, 5:00 PM")
      } finally {
        process.env.TZ = original
      }
    }
  )
})
