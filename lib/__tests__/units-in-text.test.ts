import { describe, expect, it } from "vitest"

import { asksForUnits, textInUnits } from "@/lib/units-in-text"

describe("textInUnits", () => {
  it.each([
    ["about 173 m deep, 2 km wide", "about 568 ft deep, 1.2 mi wide"],
    ["about 3,000 m", "about 9,800 ft"],
    ["The path is 85 km.", "The path is 53 mi."],
    ["in the first 5 to 10 m", "in the first 16 to 33 ft"],
    ["the top 5-10 m", "the top 16-33 ft"],
    ["at 10, 30 and 100 m", "at 33, 98 and 328 ft"],
    ["In December 2022, 30 m down", "In December 2022, 98 ft down"],
    ["one or two metres", "3.3 or 6.6 feet"],
    ["1 metre, in a 30-metre layer", "3.3 feet, in a 98-foot layer"],
    ["climbs to nearly 29 by 10 m", "climbs to nearly 29 by 33 ft"],
    ["[8.27](#3) °C", "[46.89](#3) °F"],
    ["[from 5](#1) to **10 m**", "[from 16](#1) to **33 ft**"],
    ["−2 °C air", "28 °F air"],
    ["within 8 to 9 °C", "within 46 to 48 °F"],
    ["8 °C below 30 m", "46 °F below 98 ft"],
    // How much warmer is not how warm
    ["1.2 °C warmer than usual", "2.2 °F warmer than usual"],
    ["[1 °C](#2) below normal", "[1.8 °F](#2) below normal"],
    ["rises by about 0.5 °C", "rises by about 0.9 °F"],
    ["+2 °C", "+3.6 °F"],
    ["a 2.5 m tide", "an 8.2 ft tide"],
    ["45 cm/s, 300 km²", "1 mph, 116 mi²"],
    ["about 172 m (564 ft)", "about 564 ft"],
    ["[172 m](#1) (about 560 ft)", "[564 ft](#1)"],
  ])("%s, in imperial", (from, to) => {
    expect(textInUnits(from, "imperial")).toBe(to)
  })

  it.each([
    ["reaches 7.9 mph, not 0.4 mph", "reaches 3.5 m/s, not 18 cm/s"],
    ["an 11.5 ft tide at 5 PM", "a 3.5 m tide at 5 PM"],
    ["about 172 m (564 ft)", "about 172 m"],
    ["50 °F", "10 °C"],
  ])("%s, in metric", (from, to) => {
    expect(textInUnits(from, "metric")).toBe(to)
  })

  it.each([
    "50 mmol/m³, 2 mg/L, 31.3 psu and 12 knots",
    "a river of 500 m³/s",
    "at 5 PM on 26 December, 5 in the bay and 7 million",
    "[A plume](#12) covers 89% of it (4 miles)",
  ])("leaves %s", (text) => {
    expect(textInUnits(text, "imperial")).toBe(text)
  })
})

it("knows a question that asks for units", () => {
  expect(asksForUnits("How deep is that in feet?")).toBe(true)
  expect(asksForUnits("How warm is it in Hood Canal?")).toBe(false)
  expect(asksForUnits("What is in Commencement Bay?")).toBe(false)
})
