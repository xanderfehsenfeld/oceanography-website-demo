import { describe, expect, test } from "vitest"

import {
  RETICULE_MIN_RADIUS_PX,
  RETICULE_SIZE_FRACTION,
  reticuleRadiusPx,
} from "../map-utils"

describe("reticuleRadiusPx", () => {
  test("is a fraction of the map's shorter side", () => {
    expect(reticuleRadiusPx(480, 800)).toBe(480 * RETICULE_SIZE_FRACTION)
    expect(reticuleRadiusPx(1600, 1000)).toBe(1000 * RETICULE_SIZE_FRACTION)
  })

  test("matches the previous fixed 100px radius on a 500px-wide map", () => {
    expect(reticuleRadiusPx(500, 800)).toBe(100)
  })

  test("grows with the map, e.g. when entering fullscreen", () => {
    expect(reticuleRadiusPx(1920, 1080)).toBeGreaterThan(
      reticuleRadiusPx(480, 800)
    )
  })

  test("never drops below the minimum on tiny maps", () => {
    expect(reticuleRadiusPx(100, 100)).toBe(RETICULE_MIN_RADIUS_PX)
  })
})
