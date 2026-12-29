import { describe, expect, test } from "vitest"

import { sectionColourRange, variableById } from "../variables"

describe("sectionColourRange", () => {
  const aragonite = variableById("ARAG")

  test("a section has the range of its own values", () => {
    expect(sectionColourRange(variableById("salt"), [28, 31], [20, 34])).toEqual(
      [28, 31]
    )
    expect(sectionColourRange(variableById("salt"), null, [20, 34])).toEqual([
      20, 34,
    ])
  })

  test("aragonite's reaches as far to each side of 1 as its values do", () => {
    const [low, high] = sectionColourRange(aragonite, [0.8, 1.1], [0.5, 1.8])
    expect(low).toBeCloseTo(0.8)
    expect(high).toBeCloseTo(1.2)
  })

  test("aragonite all near 1 still has a range, and none goes below 0", () => {
    expect(sectionColourRange(aragonite, [0.99, 1.01], null)).toEqual([
      0.9, 1.1,
    ])
    expect(sectionColourRange(aragonite, [0.4, 2.6], null)).toEqual([0, 2])
    expect(sectionColourRange(aragonite, null, [0.5, 1.8])).toEqual([0, 2])
  })
})
