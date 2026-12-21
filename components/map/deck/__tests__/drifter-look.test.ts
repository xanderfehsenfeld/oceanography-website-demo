import { describe, expect, test } from "vitest"

import { tailData } from "../drifter-layers"
import { DRIFT_RAMP, driftColor, lineStyle } from "../drifter-style"

describe("tailData", () => {
  const frameCount = 61
  const tracks = {
    frameCount,
    drifterCount: 2,
    positions: Float32Array.from({ length: 2 * frameCount * 2 }, (_, i) =>
      i % 2 ? 48 : Math.floor(i / 2)
    ),
  }

  test("ends at the drifter and goes back in time", () => {
    const { startIndices, attributes } = tailData(tracks, 40)
    const path = attributes.getPath.value
    const points = startIndices[1]
    expect(path[0]).toBe(10)
    expect(path[(points - 1) * 2]).toBe(40)
    // The second drifter's own track
    expect(path[(2 * points - 1) * 2]).toBe(frameCount + 40)
  })

  test("does not reach before the first frame", () => {
    const { attributes } = tailData(tracks, 3)
    expect(attributes.getPath.value[0]).toBe(0)
  })
})

describe("lines", () => {
  test("a few are wider and stronger than many", () => {
    const few = lineStyle(5)
    const many = lineStyle(200)
    expect(few.width).toBe(4)
    expect(few.alpha).toBe(1)
    expect(many.width).toBeLessThan(2)
    expect(many.alpha).toBeLessThan(few.alpha)
  })

  test("the time colours start and end at the ramp's ends, ever lighter", () => {
    expect(driftColor(0)).toEqual(DRIFT_RAMP[0])
    expect(driftColor(1)).toEqual(DRIFT_RAMP.at(-1))
    const luminance = ([r, g, b]: number[]) =>
      0.2126 * r + 0.7152 * g + 0.0722 * b
    const ramp = [0, 0.25, 0.5, 0.75, 1].map((t) => luminance(driftColor(t)))
    expect([...ramp].sort((a, b) => a - b)).toEqual(ramp)
  })
})
