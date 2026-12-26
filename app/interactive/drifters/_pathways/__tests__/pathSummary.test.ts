import { describe, expect, test } from "vitest"

import {
  decodeRegions,
  encodeRegions,
  latToCell,
  lngToCell,
} from "@/lib/places/regions"
import type { UnitSystem } from "@/lib/units"

import {
  heading,
  span,
  summarizeRoutes,
  traceRoutes,
  type Route,
  type Visit,
} from "../pathSummary"

const WATERS: Record<string, [lng: number, lat: number]> = {
  "Elliott Bay": [-122.38, 47.6],
  "East Passage": [-122.38, 47.35],
  "Rich Passage": [-122.54, 47.35],
  "Strait of Georgia": [-122.38, 48.9],
}

/** A drifter's route through the waters named, 6 hours apart, to the last */
const route = (...names: string[]): Route => {
  const all = names.map((name, i): Visit => {
    const [lng, lat] = WATERS[name]
    return { id: name, name, lng, lat, at: i * 6 }
  })
  const visits = all.filter((v, i) => names.indexOf(v.name) === i)
  return { visits, end: all.at(-1)!, hours: 24, km: 48 }
}
const times = (n: number, ...names: string[]) =>
  Array.from({ length: n }, () => route(...names))
const PACE = " On average "
/** The words, without the sentence on speed */
const text = (routes: Route[]) =>
  summarizeRoutes(routes, "metric")?.text.split(PACE)[0]

describe("summarizeRoutes", () => {
  test("a start, a place on the way and an end", () => {
    expect(text(times(5, "Elliott Bay", "East Passage", "Rich Passage"))).toBe(
      "Beginning in Elliott Bay, the drifters first float south to East Passage after several hours. Several hours later, they end up in Rich Passage, to the west."
    )
  })

  test("coming back to the start", () => {
    expect(text(times(5, "Elliott Bay", "East Passage", "Elliott Bay"))).toBe(
      "Beginning in Elliott Bay, the drifters first float south to East Passage after several hours. Several hours later, they return to Elliott Bay."
    )
  })

  test("staying, and one drifter's grammar", () => {
    expect(text(times(5, "Elliott Bay"))).toBe(
      "Beginning in Elliott Bay, the drifters stay there the whole time."
    )
    expect(text(times(1, "Elliott Bay", "Strait of Georgia"))).toBe(
      "Beginning in Elliott Bay, the drifter floats north to the Strait of Georgia after several hours."
    )
  })

  test("two starts that are never left", () => {
    expect(
      text([...times(3, "Elliott Bay"), ...times(3, "East Passage")])
    ).toBe(
      "Beginning in East Passage and Elliott Bay, the drifters stay where they began."
    )
  })

  test("several ends, a few drifters counted and many as a percentage", () => {
    const mix = (n: number) => [
      ...times(3 * n, "Elliott Bay", "East Passage"),
      ...times(n, "Elliott Bay"),
    ]
    expect(text(mix(1))).toBe(
      "Beginning in Elliott Bay, the drifters part ways: most (3 of 4) float south to East Passage after several hours, while others stay in Elliott Bay (1 of 4)."
    )
    expect(text(mix(10))).toContain("most (75%) float south to East Passage")
  })

  test("several ends after a shared way", () => {
    expect(
      text([
        ...times(2, "Elliott Bay", "East Passage", "Rich Passage"),
        ...times(2, "Elliott Bay", "East Passage"),
      ])
    ).toBe(
      "Beginning in Elliott Bay, the drifters first float south to East Passage after several hours. From there, half (2 of 4) remain in East Passage, while others continue west to Rich Passage after several hours (2 of 4)."
    )
  })

  test("no shared way is claimed when some never left", () => {
    expect(
      text([
        ...times(3, "Elliott Bay", "East Passage", "Rich Passage"),
        ...times(2, "Elliott Bay"),
      ])
    ).toBe(
      "Beginning in Elliott Bay, the drifters part ways: most (3 of 5) float southwest to Rich Passage by way of East Passage after about half a day, while others stay in Elliott Bay (2 of 5)."
    )
  })

  test("an end that others began in is not gone on to", () => {
    expect(
      text([
        ...times(3, "Elliott Bay", "East Passage"),
        ...times(1, "Elliott Bay", "East Passage", "Elliott Bay"),
        ...times(2, "Rich Passage", "East Passage", "Elliott Bay"),
      ])
    ).toContain("while others end up in Elliott Bay after several hours")
  })

  test("a stray drifter's end is left out", () => {
    const summary = summarizeRoutes(
      [
        ...times(9, "Elliott Bay", "East Passage"),
        ...times(1, "Elliott Bay", "Strait of Georgia"),
      ],
      "metric"
    )
    expect(summary?.text).toContain(
      "the drifters float south to East Passage after several hours. On average"
    )
    expect(summary?.places).toEqual(["Elliott Bay", "East Passage"])
  })

  test("waters that only some come to are mentioned after the rest", () => {
    expect(
      text([
        ...times(4, "Elliott Bay"),
        ...times(2, "Elliott Bay", "Rich Passage", "Elliott Bay"),
      ])
    ).toBe(
      "Beginning in Elliott Bay, the drifters mostly stay there. Some also pass through Rich Passage."
    )
  })

  test("speed, distance and how far that gets them", () => {
    const pace = (system: UnitSystem, ...names: string[]) =>
      summarizeRoutes(times(2, ...names), system)?.text.split(PACE)[1]
    // 48 km in 24 hours; East Passage is 28 km from Elliott Bay
    expect(pace("imperial", "Elliott Bay", "East Passage")).toBe(
      "they move at about 1.2 mph, covering 30 miles, and end 17 miles from where they began."
    )
    expect(pace("metric", "Elliott Bay", "East Passage")).toBe(
      "they move at about 56 cm/s, covering 48 km, and end 28 km from where they began."
    )
    expect(
      pace("imperial", "Elliott Bay", "East Passage", "Elliott Bay")
    ).toContain("covering 30 miles, and end where they began.")
  })

  test("no drifters, no sentence", () => {
    expect(summarizeRoutes([], "metric")).toBeNull()
  })
})

test("span: times in words, none under an hour", () => {
  expect([0.5, 2, 4, 8, 12, 24, 48, 72, 120].map(span)).toEqual([
    null,
    "an hour or two",
    "a few hours",
    "several hours",
    "about half a day",
    "about a day",
    "about two days",
    "about three days",
    "about 5 days",
  ])
})

test("heading: eight winds, none for a short move", () => {
  const from = { lng: -122.4, lat: 47.6 }
  expect(heading(from, { lng: -122.4, lat: 47.5 })).toBe("south")
  expect(heading(from, { lng: -122.55, lat: 47.7 })).toBe("northwest")
  expect(heading(from, { lng: -122.4, lat: 47.601 })).toBeNull()
})

test("traceRoutes: brushed bays, unnamed gaps and ended tracks", () => {
  // One row of water, 10 cells each: Start Bay, Side Cove, no name, Far Channel
  const col0 = Math.floor(lngToCell(-122.4))
  const row0 = Math.floor(latToCell(47.6))
  const names = ["Start Bay", "Side Cove", "Far Channel"]
  const cells = new Uint16Array(60)
  cells.fill(1, 0, 10).fill(2, 10, 20).fill(3, 50, 60)
  const grid = decodeRegions(
    encodeRegions(
      {
        col0,
        row0,
        cols: 60,
        rows: 1,
        attribution: "",
        regions: names.map((name) => ({ id: name, name })),
      },
      cells
    ).buffer as ArrayBuffer
  )
  const lng = (col: number) => ((col0 + col + 0.5) / 2 ** 18) * 360 - 180
  const lat =
    (Math.atan(Math.sinh(Math.PI * (1 - (2 * (row0 + 0.5)) / 2 ** 18))) * 180) /
    Math.PI
  const tracks = {
    frameCount: 5,
    drifterCount: 2,
    positions: Float32Array.from([
      ...[5, 15, 35, 55, 55].flatMap((col) => [lng(col), lat]),
      ...[5, 5, NaN, NaN, NaN].flatMap((col) => [lng(col), lat]),
    ]),
  }
  const read = (hoursPerFrame: number) =>
    traceRoutes(grid, tracks, [0, 1], 0, 4, hoursPerFrame).map(
      ({ visits, end }) => [visits.map((v) => v.name), end.name]
    )
  expect(read(1)).toEqual([
    [["Start Bay", "Far Channel"], "Far Channel"],
    [["Start Bay"], "Start Bay"],
  ])
  const [there, stayed] = traceRoutes(grid, tracks, [0, 1], 0, 4, 1)
  // It came to the channel an hour before the end; the other track stops at 1
  expect([there.end.at, there.hours, stayed.hours]).toEqual([3, 4, 1])
  expect(there.km).toBeCloseTo(
    // 50 cells, as wide on the ground as they are here
    (50 / 2 ** 18) * 360 * 111.2 * Math.cos((lat * Math.PI) / 180),
    1
  )
  // Long enough in the cove for it to be a stop
  expect(read(4)[0][0]).toEqual(names)
})
