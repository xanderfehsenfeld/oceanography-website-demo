import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"

import type {
  ForecastManifest,
  ForecastMoorings,
  Mooring,
} from "@/lib/ocean/forecast"
import {
  buildTimeline,
  daysBefore,
  joinMoorings,
  mooringInView,
  nearestMooring,
} from "@/lib/ocean/forecast-timeline"
import { tideAt, tideTrend } from "@/lib/ocean/tide"
import TideLine from "@/components/charts/tide-line"

const mooring = (label: string, lat: number, lon: number): Mooring => ({
  label,
  lat,
  lon,
  knots: 10,
  zeta: [0, 1, 1],
  wind: {
    u: [0, 0, 0],
    v: [5, 5, 5],
    source: ["observed", "forecast", "forecast"],
    forecast: { office: null, updated: null },
    station: null,
  },
})
const manifest = (date: string) =>
  ({ date, start: `${date}T00:00:00Z` }) as ForecastManifest
const file = (date: string, zeta: number[]): ForecastMoorings => ({
  date,
  start: `${date}T00:00:00Z`,
  hours: zeta.length,
  moorings: { a: { ...mooring("in A", 47, -122), zeta, wind: null } },
})

describe("the tide", () => {
  it("moves between hours, and is unknown outside them", () => {
    expect(tideAt([0, 1], 0.25)).toBe(0.25)
    expect(tideAt([0, 1], 1)).toBe(1)
    expect(tideAt([0, 1], 1.1)).toBeNaN()
    expect(tideAt([0, 1], -1)).toBeNaN()
  })

  it("rises, falls, or neither", () => {
    expect(tideTrend([0, 1, 0], 0)).toBe(", rising")
    expect(tideTrend([0, 1, 0], 1)).toBe(", falling")
    expect(tideTrend([1, 1], 0)).toBe("")
    expect(tideTrend([1, 2], 1)).toBe("")
  })
})

describe("moorings", () => {
  it("joins the day before's forecast, for drifters that are still its", () => {
    const latest = manifest("2026-12-22")
    const before = manifest("2026-12-21")
    expect(daysBefore(latest, Date.parse(before.start))).toBe(1)
    const timeline = buildTimeline(latest, [before], 72)
    const day = Array.from({ length: 73 }, () => 1)
    const joined = joinMoorings(timeline, [
      file("2026-12-21", day),
      file(
        "2026-12-22",
        day.map(() => 2)
      ),
    ])!
    expect(joined.start).toBe(Date.parse(before.start))
    expect(joined.moorings.a.zeta.slice(23, 25)).toEqual([1, 2])
  })

  it("is null for a forecast published without them", () => {
    const timeline = buildTimeline(manifest("2026-12-22"), [], 72)
    expect(joinMoorings(timeline, [null])).toBeNull()
  })

  it("picks the nearest, and the first until there is a place", () => {
    const sound = mooring("sound", 47.86, -122.43)
    const coast = mooring("coast", 47, -124.5)
    const near = (lat: number, lng: number) =>
      nearestMooring([sound, coast], { lat, lng })
    expect(near(47.5, -122.4)).toBe(sound)
    expect(near(46.7, -124)).toBe(coast)
    expect(nearestMooring([sound, coast], null)).toBe(sound)
    expect(nearestMooring([], null)).toBeNull()
  })

  it("picks for a view: a local one only when the others are out of it", () => {
    const sound = mooring("sound", 47.86, -122.43)
    const coast = mooring("coast", 47, -124.5)
    const south = mooring("south", 47.31, -122.71)
    const pick = (west: number, s: number, east: number, north: number) =>
      mooringInView([sound, coast], [south], { west, south: s, east, north })
    // The whole coast, whose middle is nearest South Sound
    expect(pick(-125, 46, -121, 49)).toBe(sound)
    // The shelf, with Puget Sound at its edge
    expect(pick(-127.5, 46, -122.3, 48.7)).toBe(coast)
    expect(pick(-123.2, 47, -122.3, 47.6)).toBe(south)
    expect(mooringInView([sound], [south], null)).toBe(sound)
  })
})

describe("TideLine", () => {
  afterEach(cleanup)
  const at = mooring("in Puget Sound", 47, -122)
  it("says the sea level and the wind", () => {
    render(<TideLine mooring={at} hour={0.5} />)
    expect(screen.getByTestId("tide-line").textContent).toMatch(
      /^Sea level \+1\.6 ft, rising · wind 10 knots from the S.*, in Puget Sound$/
    )
  })
  it("leaves out the wind under the surface", () => {
    render(<TideLine mooring={at} hour={1} withWind={false} />)
    expect(screen.getByTestId("tide-line").textContent).toBe(
      "Sea level +3.3 ft, in Puget Sound"
    )
  })
  it("says nothing outside the series", () => {
    render(<TideLine mooring={at} hour={99} />)
    expect(screen.queryByTestId("tide-line")).toBeNull()
  })
})
