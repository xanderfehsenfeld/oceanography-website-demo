import { describe, expect, it } from "vitest"

import type { ForecastManifest, ForecastMoorings } from "@/lib/ocean/forecast"
import {
  buildTimeline,
  earlierDates,
  framesOf,
  mooringSeries,
} from "@/lib/ocean/forecast-timeline"
import { compassFrom, KNOTS, windAt } from "@/lib/ocean/wind"

import {
  buildDrifters,
  driftersAt,
  metresBetween,
  parseDrifterTime,
  trailOf,
} from "../drifters"
import { isobaths } from "../isobaths"
import { movieById, MOVIES } from "../movies"

const HOUR = 3_600_000

describe("drifter times", () => {
  it("reads LiveOcean's Pacific labels as UTC", () => {
    expect(parseDrifterTime("12/21/2026 - 04PM PST")).toBe(
      Date.UTC(2026, 11, 22, 0)
    )
    expect(parseDrifterTime("07/04/2026 - 12AM PDT")).toBe(
      Date.UTC(2026, 6, 4, 7)
    )
    expect(parseDrifterTime("07/04/2026 - 12PM PDT")).toBe(
      Date.UTC(2026, 6, 4, 19)
    )
    expect(parseDrifterTime("Jul 4, 2026, 5:00 PM")).toBeNull()
  })
})

describe("drifters", () => {
  // One drifter going 0.01° north an hour, one that strands after an hour
  const set = buildDrifters(
    [
      { x: ["-122.5", "-122.5", "-122.5"], y: ["47.00", "47.01", "47.02"] },
      { x: ["-122.4", "-122.4", "nan"], y: ["47.5", "47.5", "nan"] },
    ],
    ["12/21/2026 - 04PM PST", "12/21/2026 - 05PM PST", "12/21/2026 - 06PM PST"]
  )
  const t0 = Date.UTC(2026, 11, 22, 0)

  it("moves between hours, with the hour's velocity", () => {
    const [a, b] = driftersAt(set, t0 + HOUR / 2)
    expect(a.lat).toBeCloseTo(47.005, 5)
    expect(a.u).toBeCloseTo(0, 6)
    // 0.01° of latitude is 1.11 km, in an hour
    expect(a.speed).toBeCloseTo(1112 / 3600, 2)
    expect(b.speed).toBe(0)
  })

  it("leaves out a drifter that has stranded, and all outside the three days", () => {
    expect(driftersAt(set, t0 + 1.5 * HOUR).map((d) => d.index)).toEqual([0])
    expect(driftersAt(set, t0 - HOUR)).toEqual([])
    expect(driftersAt(set, t0 + 3 * HOUR)).toEqual([])
  })

  it("draws a trail up to where the drifter is", () => {
    const trail = trailOf(set, 0, t0 + 1.5 * HOUR, 6)
    expect(trail).toHaveLength(3)
    expect(trail[2][1]).toBeCloseTo(47.015, 5)
  })

  it("measures distances in metres", () => {
    expect(metresBetween(0, 0, 0, 1)).toBeCloseTo(111_195, -1)
    expect(metresBetween(0, 60, 1, 60)).toBeCloseTo(111_195 / 2, -2)
  })
})

describe("isobaths", () => {
  // Depth growing west to east: 0, 100, 200, 300, 400 m in each row
  const grid = {
    rows: 4,
    cols: 5,
    lat: Float64Array.from([47, 47.1, 47.2, 47.3]),
    lon: Float64Array.from([-125, -124.9, -124.8, -124.7, -124.6]),
  }
  const depth = Array.from({ length: 20 }, (_, i) => (i % 5) * 100)

  it("draws a line where the floor crosses the depth, not round the grid's edge", () => {
    const lines = isobaths(depth, grid, [250])
    expect(lines.length).toBeGreaterThan(0)
    for (const { depth: d, path } of lines) {
      expect(d).toBe(250)
      for (const [lon, lat] of path) {
        // between the 200 m and 300 m columns
        expect(lon).toBeGreaterThan(-124.81)
        expect(lon).toBeLessThan(-124.69)
        expect(lat).toBeGreaterThanOrEqual(47)
        expect(lat).toBeLessThanOrEqual(47.3)
      }
    }
  })

  it("counts land as shallow", () => {
    const withLand = depth.map((d, i) => (i % 5 === 0 ? NaN : d))
    expect(isobaths(withLand, grid, [50]).length).toBeGreaterThan(0)
  })
})

describe("wind", () => {
  it("names the direction the wind comes from", () => {
    // blowing towards the north: a south wind
    expect(compassFrom(0, 5)).toBe("S")
    expect(compassFrom(-5, 0)).toBe("E")
    expect(compassFrom(3, -3)).toBe("NW")
  })

  const wind = {
    u: [0, 10, null],
    v: [5, 5, null],
    source: ["observed", "forecast", null] as (
      "forecast" | "observed" | null
    )[],
    forecast: { office: "SEW", updated: null },
    station: null,
  }

  it("blends between hours and keeps the source", () => {
    const w = windAt(wind, 0.5)!
    expect(w.u).toBeCloseTo(5)
    expect(w.knots).toBeCloseTo(Math.hypot(5, 5) * KNOTS)
    expect(windAt(wind, 0.2)!.source).toBe("observed")
    expect(windAt(wind, 0.8)!.source).toBe("forecast")
  })

  it("has none for an hour without wind", () => {
    expect(windAt(wind, 2)).toBeNull()
    expect(windAt(null, 0)).toBeNull()
    expect(windAt(wind, 5)).toBeNull()
  })
})

const manifest = (date: string, hours: number[]): ForecastManifest =>
  ({
    date,
    start: `${date}T00:00:00Z`,
    regions: {
      full: { series: { oxygen: { bottom: { hours } } } },
    },
  }) as unknown as ForecastManifest

describe("timeline", () => {
  const fourHourly = [0, 4, 8, 12, 16, 20, 24, 28, 72]
  const d22 = manifest("2026-12-22", fourHourly)
  const d21 = manifest("2026-12-21", fourHourly)
  const d20 = manifest("2026-12-20", fourHourly)

  it("joins the first day of earlier forecasts before the latest", () => {
    const t = buildTimeline(d22, [d21, d20], 72)
    expect(t.start).toBe(Date.parse("2026-12-20T00:00:00Z"))
    expect(t.last).toBe(48 + 72)
    expect(t.parts.map((p) => [p.manifest.date, p.from, p.to])).toEqual([
      ["2026-12-20", 0, 24],
      ["2026-12-21", 24, 48],
      ["2026-12-22", 48, 121],
    ])
    const frames = framesOf(t, "full", "oxygen", "bottom")
    // each earlier day's frames until the next forecast starts
    expect(
      frames.slice(0, 7).map((f) => [f.manifest.date, f.step, f.hour])
    ).toEqual([
      ["2026-12-20", 0, 0],
      ["2026-12-20", 1, 4],
      ["2026-12-20", 2, 8],
      ["2026-12-20", 3, 12],
      ["2026-12-20", 4, 16],
      ["2026-12-20", 5, 20],
      ["2026-12-21", 0, 24],
    ])
    expect(frames.at(-1)).toMatchObject({ step: 8, hour: 120 })
  })

  it("stops at a missing day", () => {
    const t = buildTimeline(d22, [null, d20], 72)
    // 20th to 22nd is within three days, so the 20th still reaches it
    expect(t.parts.map((p) => p.manifest.date)).toEqual([
      "2026-12-20",
      "2026-12-22",
    ])
    expect(buildTimeline(d22, [], 72).parts).toHaveLength(1)
    const old = manifest("2026-12-15", fourHourly)
    expect(buildTimeline(d22, [old], 72).parts).toHaveLength(1)
  })

  it("takes each forecast's own sea level and wind for its hours", () => {
    const t = buildTimeline(d22, [d21], 72)
    const file = (date: string, z: number): ForecastMoorings => ({
      date,
      start: `${date}T00:00:00Z`,
      hours: 73,
      moorings: {
        m: {
          label: "here",
          lat: 47,
          lon: -124,
          knots: 20,
          zeta: new Array(73).fill(z),
          wind: {
            u: new Array(73).fill(z),
            v: new Array(73).fill(0),
            source: new Array(73).fill("forecast"),
            forecast: { office: null, updated: null },
            station: null,
          },
        },
      },
    })
    const s = mooringSeries(
      t,
      [file("2026-12-21", 1), file("2026-12-22", 2)],
      "m"
    )
    expect(s.zeta).toHaveLength(24 + 73)
    expect(s.zeta[23]).toBe(1)
    expect(s.zeta[24]).toBe(2)
    expect(s.wind!.u[0]).toBe(1)
    expect(s.wind!.u[96]).toBe(2)
    // a day without a file has no sea level
    const gap = mooringSeries(t, [null, file("2026-12-22", 2)], "m")
    expect(gap.zeta[0]).toBeNaN()
  })

  it("names the days before a forecast", () => {
    expect(earlierDates("2026-01-01", 2)).toEqual(["2025-12-31", "2025-12-30"])
  })
})

describe("movies", () => {
  it("has every movie LiveOcean makes, each once", () => {
    const ids = MOVIES.map((m) => m.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(ids).toHaveLength(12)
    expect(movieById("P1_PS_temp_top")?.variable).toBe("temp")
  })

  it("puts each movie's area inside the site's maps and has drifters for the currents", () => {
    for (const m of MOVIES) {
      if (m.bounds) {
        expect(m.bounds.west).toBeLessThan(m.bounds.east)
        expect(m.bounds.south).toBeLessThan(m.bounds.north)
      }
      if (m.variable === "speed") expect(m.drifters).toBeTruthy()
      for (const inset of m.insets ?? [])
        expect(inset.bounds.south).toBeGreaterThanOrEqual(44.2)
    }
  })
})
