import { describe, expect, it } from "vitest"

import { fixed, shownUnit, signedLevel, ticksIn, wordedMeasure } from "../units"

const shown = (v: number, metric: string, isDifference = false) =>
  shownUnit(metric, "imperial", isDifference).toShown(v)

describe("shownUnit", () => {
  it("uses the exact definitions", () => {
    expect(shown(0.3048, "m")).toBeCloseTo(1, 12)
    expect(shown(1.609344, "km")).toBeCloseTo(1, 12)
    expect(shown(2.54, "cm")).toBeCloseTo(1, 12)
    expect(shown(1.609344 ** 2, "km²")).toBeCloseTo(1, 12)
    expect(shown(0.44704, "m/s")).toBeCloseTo(1, 12)
    expect(shown(44.704, "cm/s")).toBeCloseTo(1, 12)
  })

  it("converts how warm it is", () => {
    expect(shown(0, "°C")).toBe(32)
    expect(shown(100, "°C")).toBeCloseTo(212, 12)
    expect(shown(-40, "°C")).toBeCloseTo(-40, 12)
    expect(shown(10, "°C")).toBeCloseTo(50, 12)
  })

  it("converts how much warmer it is without the 32", () => {
    expect(shown(0, "°C", true)).toBe(0)
    expect(shown(2, "°C", true)).toBeCloseTo(3.6, 12)
    expect(shown(-1.5, "°C", true)).toBeCloseTo(-2.7, 12)
    // The difference of two temperatures is the same either way
    expect(shown(15, "°C") - shown(12, "°C")).toBeCloseTo(shown(3, "°C", true))
  })

  it("goes back to the metric value it came from", () => {
    for (const metric of ["°C", "m", "cm", "km", "km²", "m/s", "cm/s"])
      for (const v of [-12.34, 0, 0.001, 987.6]) {
        const unit = shownUnit(metric, "imperial")
        expect(unit.toMetric(unit.toShown(v))).toBeCloseTo(v, 9)
      }
  })

  it("rounds once, after converting", () => {
    // 9.96 °C is 49.928 °F; from 10.0 it would be 50.0
    expect(shownUnit("°C", "imperial").text(9.96, 1)).toBe("49.9 °F")
    expect(shownUnit("m", "imperial").text(0.95, 2)).toBe("3.1 ft")
    expect(shownUnit("m", "imperial").text(100, 0)).toBe("328 ft")
    expect(shownUnit("cm/s", "imperial").text(56, 0)).toBe("1.25 mph")
    expect(shownUnit("°C", "metric").text(9.96, 1)).toBe("10.0 °C")
  })

  it("leaves metric values, and units without a counterpart, alone", () => {
    for (const metric of ["psu", "mg/L", "mmol/m³", "µM", "g/kg", "Ω"]) {
      const unit = shownUnit(metric, "imperial")
      expect(unit.text(12.3, 1)).toBe(`12.3 ${metric}`)
      expect(unit).toBe(shownUnit(metric, "metric"))
    }
    expect(shownUnit("m", "metric").text(200, 0)).toBe("200 m")
    // pH has no unit
    expect(shownUnit("", "imperial").text(7.92, 2)).toBe("7.92")
  })
})

it("never writes a negative zero", () => {
  expect(fixed(-0.04, 1)).toBe("0.0")
  expect(fixed(-0.06, 1)).toBe("-0.1")
})

it("signs a height above or below mean sea level", () => {
  expect(signedLevel(1, "metric")).toBe("+1.00 m")
  expect(signedLevel(-2, "imperial")).toBe("−6.6 ft")
})

it("puts round numbers of the shown unit where they are", () => {
  const ticks = ticksIn(shownUnit("°C", "imperial"), 6, 20, 4)
  expect(ticks.map((t) => t.value)).toEqual([45, 50, 55, 60, 65])
  expect(ticks[1].at).toBeCloseTo(10, 12)
  // Down an axis that has the surface at the top
  expect(
    ticksIn(shownUnit("m", "metric"), 50, 0, 4).map((t) => t.value)
  ).toEqual([50, 40, 30, 20, 10, 0])
})

it("words a measure for a sentence", () => {
  expect(wordedMeasure([10, 200], "m", "metric")).toBe("10 to 200 m")
  expect(wordedMeasure([10, 200], "m", "imperial")).toBe("33 to 656 ft")
  expect(wordedMeasure([10, 30, 100], "m", "imperial", false, "and")).toBe(
    "33, 98 and 328 ft"
  )
  expect(wordedMeasure(4, "km", "imperial")).toBe("2.5 mi")
  expect(wordedMeasure(0.8, "°C", "imperial", true)).toBe("1.4 °F")
  expect(wordedMeasure(1000, "m", "imperial")).toBe("3,281 ft")
})
