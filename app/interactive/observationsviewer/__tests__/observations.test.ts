import { describe, expect, it } from "vitest"

import {
  agreement,
  castsPerMonth,
  inBox,
  monthOf,
  parseBottles,
  parseCasts,
  toCsv,
  type BottleTable,
  type CastTable,
} from "../observations"

const TIME = Date.UTC(2017, 2, 1, 0, 30)
const info: CastTable = {
  cid: { "0": 0, "7": 1 },
  lon: { "0": -122.4, "7": -125 },
  lat: { "0": 47.6, "7": 48 },
  time: { "0": TIME, "7": Date.UTC(2017, 11, 31, 23) },
  name: { "0": "PSB003", "7": "bottle/rossette/net" },
  cruise: { "0": null, "7": 'a "b"' },
}
const none = { "3": null, "5": null, "9": null }
const bottles: BottleTable = {
  // rows of a cast are not in order of depth
  cid: { "3": 0, "5": 0, "9": 0 },
  z: { "3": -30, "5": -1, "9": -10 },
  source: { "3": "ecology_nc", "5": "ecology_nc", "9": "ecology_nc" },
  CT: { "3": 8, "5": 10, "9": 9 },
  SA: { "3": 30, "5": null, "9": 29 },
  "DO (uM)": none,
  "NO3 (uM)": none,
  "DIC (uM)": none,
  "TA (uM)": none,
}

describe("observations", () => {
  it("counts months from January 2013, in UTC", () => {
    expect(monthOf(Date.UTC(2013, 0, 1))).toBe(0)
    expect(monthOf(TIME)).toBe(50)
  })

  it("reads casts, and leaves out names that are an instrument", () => {
    const casts = parseCasts(2017, info)
    expect(casts.map((c) => c.id)).toEqual(["2017-0", "2017-1"])
    expect(casts.map((c) => c.station)).toEqual(["PSB003", null])
  })

  it("orders a cast's bottles by depth and skips missing values", () => {
    const cast = parseBottles(2017, bottles).get("2017-0")!
    expect(cast.maxDepth).toBe(30)
    expect(cast.depths).toEqual([1, 10, 30])
    expect(cast.profiles.CT).toEqual({ depth: [1, 10, 30], value: [10, 9, 8] })
    expect(cast.profiles.SA).toEqual({ depth: [10, 30], value: [29, 30] })
    expect(cast.profiles["DO (uM)"]).toBeUndefined()
  })

  it("counts the casts of an area by month", () => {
    const casts = parseCasts(2017, info)
    const box = { west: -123, south: 47, east: -122, north: 48 }
    expect(casts.filter((c) => inBox(box, c)).map((c) => c.id)).toEqual([
      "2017-0",
    ])
    expect(casts.every((c) => inBox(null, c))).toBe(true)
    const counts = castsPerMonth(casts)
    expect(counts[50]).toBe(1)
    expect(counts[59]).toBe(1)
    expect(counts.reduce((a, b) => a + b)).toBe(2)
  })

  it("pairs each measured value with the model's and sums up the misses", () => {
    const model = {
      ...bottles,
      CT: { "3": 9, "5": 10, "9": 12 },
      SA: { "3": 31, "5": 25, "9": 29 },
    }
    const data = parseBottles(2017, bottles, model)
    const { CT, SA } = data.get("2017-0")!.profiles
    expect(CT!.model).toEqual([10, 12, 9])
    // the bottle without a salinity is not compared
    expect(SA!.model).toEqual([29, 31])
    // misses of 0, 3 and 1
    const misses = agreement([CT!])!
    expect(misses.count).toBe(3)
    expect(misses.bias).toBeCloseTo(4 / 3)
    expect(misses.rms).toBeCloseTo(Math.sqrt(10 / 3))
    const [first] = parseCasts(2017, info)
    expect(toCsv([first], data).split("\n")[1]).toMatch(/,1,10,10,,,/)
  })

  it("has nothing to compare without the model's file", () => {
    const { CT } = parseBottles(2017, bottles).get("2017-0")!.profiles
    expect(agreement([CT!])).toBeNull()
  })

  it("writes one CSV row per bottle, and quotes text", () => {
    const [first, second] = parseCasts(2017, info)
    const data = parseBottles(2017, bottles)
    const rows = toCsv([first, second], data).split("\n")
    expect(rows).toHaveLength(4)
    expect(rows[0].split(",")).toHaveLength(rows[1].split(",").length)
    expect(rows[1]).toBe(
      '2017-03-01T00:30:00.000Z,47.6,-122.4,"WA Department of Ecology","PSB003",,1,10,,,,,,,,,,,'
    )
  })
})
