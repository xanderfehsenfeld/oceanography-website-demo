import { promises as fs } from "fs"

import { describe, expect, it } from "vitest"

import {
  cellsIn,
  checkCells,
  errorPhrase,
  evidence,
  worstArea,
  type CheckCell,
  type Halves,
  type ModelCheck,
} from "../model-check"

/** n casts that are all wrong by the same amount */
const all = (n: number, e: number): [number, number, number] => [
  n,
  n * e,
  n * e * e,
]
const cell = (area: string, lng: number, halves: Halves): CheckCell => ({
  lng,
  lat: 47.5,
  area,
  sources: [[0, halves[0][0] + halves[1][0]]],
  sums: { oxygen: { bottom: halves } },
})
const check: ModelCheck = {
  model: "test",
  years: [2013, 2023],
  sources: ["WA Ecology", "WOAC cruises"],
  cells: [
    cell("Hood Canal", -123, [all(30, -62.5), all(30, 0)]),
    cell("Main Basin", -122.4, [all(90, -6.25), all(4, 0)]),
  ],
}
const summer = {
  field: "oxygen",
  band: "bottom",
  month: 7,
} as const

describe("checkCells", () => {
  it("adds up the casts of the half of the year, in mg/L", () => {
    const r = checkCells(check, [check.cells[0]], {
      ...summer,
      band: "bottom",
    })!
    expect(r).toMatchObject({
      casts: 30,
      verdict: "poor",
      leans: "low",
      half: 0,
    })
    expect(r.bias).toBeCloseTo(-2)
    expect(errorPhrase("oxygen", r, "metric")).toBe(
      "2.0 mg/L too low on average"
    )
    expect(evidence(check, r)).toBe("30 casts, Apr–Sep 2013–2023 (WA Ecology)")
  })

  it("uses the whole year when a half has too few casts", () => {
    const r = checkCells(check, [check.cells[1]], {
      field: "oxygen",
      band: "bottom",
      month: 1,
    })!
    expect(r).toMatchObject({ casts: 94, half: null, verdict: "good" })
  })

  it("does not judge from a few casts, or none", () => {
    const few = cell("South Sound", -122.9, [all(3, 90), all(2, 90)])
    expect(
      checkCells(check, [few], { field: "oxygen", band: "bottom" })?.verdict
    ).toBe("few")
    expect(
      checkCells(check, [few], { field: "salt", band: "bottom" })
    ).toBeNull()
  })

  it("says errors go either way when they cancel out", () => {
    const mixed = cell("x", 0, [[40, 0, 40 * 62.5 ** 2], all(0, 0)])
    const r = checkCells(check, [mixed], {
      field: "oxygen",
      band: "bottom",
    })!
    expect(errorPhrase("oxygen", r, "metric")).toBe(
      "typically off by 2.0 mg/L, either way"
    )
  })
})

it("finds the water in view and names the worst part of it", () => {
  const overall = checkCells(check, check.cells, summer)!
  expect(overall.verdict).toBe("fair")
  expect(worstArea(check, check.cells, summer, overall)?.area).toBe(
    "Hood Canal"
  )
  expect(
    cellsIn(check, { west: -122.5, east: -122, south: 47, north: 48 })
  ).toEqual([check.cells[1]])
})

describe("the built file", () => {
  it("holds the casts of the Observations Viewer, and finds Hood Canal's low oxygen", async () => {
    const built = JSON.parse(
      await fs.readFile("public/data/model-check.json", "utf-8")
    ) as ModelCheck
    const casts = built.cells.flatMap((c) => c.sources.map(([, n]) => n))
    expect(casts.reduce((a, b) => a + b, 0)).toBeGreaterThan(7000)
    const hood = built.cells.filter((c) => c.area === "Hood Canal")
    const r = checkCells(built, hood, summer)!
    expect(r.casts).toBeGreaterThan(100)
    expect(r).toMatchObject({ verdict: "poor", leans: "low" })
    // A cast counts once, however many depths it has
    const column = checkCells(built, built.cells, {
      field: "temp",
      band: "column",
    })!
    expect(column.casts).toBeLessThanOrEqual(casts.reduce((a, b) => a + b, 0))
  })
})
