import { describe, expect, it } from "vitest"

import type { CheckResult } from "@/lib/ocean/model-check"
import { KNOTS } from "@/lib/ocean/wind"
import type { UnitSystem } from "@/lib/units"

import {
  changeOfNote,
  partOfDay,
  tideSentence,
  trustSentence,
  turningPoints,
  windSentence,
} from "../briefing"
import type { Outlook } from "../useOutlook"

// Tuesday 22 December 2026, noon Pacific
const NOON = Date.UTC(2026, 11, 22, 20)
const HOUR = 3_600_000

/** Hourly wind blowing from the south (positive) or north, in knots */
const southerly = (knots: number[]) => ({
  start: NOON,
  u: knots.map(() => 0),
  v: knots.map((k) => k / KNOTS),
})
const ramp = (from: number, to: number, hours: number) =>
  Array.from({ length: hours }, (_, i) => from + ((to - from) * i) / hours)

describe("partOfDay", () => {
  it("names the same hours the same way", () => {
    expect(partOfDay(NOON)).toBe("Tuesday afternoon")
    expect(partOfDay(NOON + 7 * HOUR)).toBe("Tuesday evening")
    expect(partOfDay(NOON + 13 * HOUR)).toBe("early Wednesday")
    expect(partOfDay(NOON + 20 * HOUR)).toBe("Wednesday morning")
  })
})

it("keeps only the turning points of a series", () => {
  const points = [...ramp(0, 10, 10), ...ramp(10, 0, 11)].map(
    (v): [number, number] => [0, v]
  )
  expect(turningPoints(points, 1)).toEqual([0, 10, 20])
})

describe("windSentence", () => {
  it("follows the wind up and round", () => {
    const text = windSentence(
      "in South Sound",
      southerly([...ramp(8, 20, 18), ...ramp(20, -15, 18), -15, -15]),
      NOON
    )
    expect(text).toMatch(
      /^Wind in South Sound: 8 knots from the S now, building to (19|20) by Wednesday morning, then easing to 15 from the N by /
    )
  })

  it("says steady wind is steady, and light wind light", () => {
    expect(windSentence("Seattle", southerly(ramp(12, 13, 24)), NOON)).toBe(
      "Wind at Seattle: 12 knots from the S now and little changed."
    )
    expect(windSentence("Seattle", southerly(ramp(2, 3, 24)), NOON)).toBe(
      "Wind at Seattle: light now and little changed."
    )
  })

  it("says nothing without a few hours of wind", () => {
    expect(windSentence("Seattle", southerly([5, 5]), NOON)).toBeNull()
  })
})

it("gives the highest and lowest water still to come", () => {
  const zeta = [0, 3, 0, 1, -1, 2, -2, 0]
  // The 3 m is past
  const said = (system: UnitSystem) =>
    tideSentence(zeta, NOON, NOON + 2 * HOUR, system)
  expect(said("metric")).toBe(
    "Highest tide +2.00 m around Tue, 5 PM, lowest −2.00 m around Tue, 6 PM (from mean sea level)."
  )
  expect(said("imperial")).toBe(
    "Highest tide +6.6 ft around Tue, 5 PM, lowest −6.6 ft around Tue, 6 PM (from mean sea level)."
  )
})

it("mentions the biggest change, and only a big one", () => {
  const outlook = (to: number) =>
    ({
      items: [
        {
          kind: "ranked",
          variable: "salt",
          values: [28, to],
          days: [{ usual: [26, 27, 28, 29, 30] }, null],
        },
      ],
    }) as unknown as Outlook
  expect(changeOfNote(outlook(25), 0, () => "Thursday", "imperial")).toBe(
    "Salinity falls from 28.0 to 25.0 psu by Thursday."
  )
  expect(
    changeOfNote(outlook(27.9), 0, () => "Thursday", "imperial")
  ).toBeNull()
})

it("rises to a temperature, but is off by a difference of temperatures", () => {
  const warming = {
    items: [
      {
        kind: "ranked",
        variable: "temp",
        values: [10, 15],
        days: [{ usual: [8, 9, 10, 11, 12] }, null],
      },
    ],
  } as unknown as Outlook
  expect(changeOfNote(warming, 0, () => "Thursday", "imperial")).toBe(
    "Temperature rises from 50.0 to 59.0 °F by Thursday."
  )
  const poor: CheckResult = {
    casts: 90,
    bias: 2,
    error: 3,
    verdict: "poor",
    leans: "high",
    half: null,
    sources: [],
  }
  expect(trustSentence([["temp", poor]], "imperial")).toContain(
    "(3.6 °F too warm on average)"
  )
})

it("warns only of what the model gets wrong", () => {
  const result = {
    casts: 90,
    bias: 6.2,
    error: 9,
    verdict: "poor",
    leans: "high",
    half: null,
    sources: [],
  } as const
  expect(
    trustSentence(
      [
        ["temp", { ...result, sources: [], verdict: "good" }],
        ["NO3", { ...result, sources: [] }],
      ],
      "imperial"
    )
  ).toBe(
    "Past measurements say to be wary of the model's surface nitrate here (6 µM too high on average)."
  )
  expect(trustSentence([["temp", null]], "metric")).toBeNull()
})
