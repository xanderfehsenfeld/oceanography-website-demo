import { describe, expect, test } from "vitest"

import {
  insetScaleTicks,
  SCALE_MIN_LENGTH_PX,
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

describe("insetScaleTicks", () => {
  const horizontal = {
    min: -124,
    max: -122,
    totalPx: 1000,
    insetStart: 70,
    insetEnd: 70,
    isHorizontal: true,
  }

  test("only covers the space between the insets", () => {
    const scale = insetScaleTicks(horizontal)!
    expect(scale.length).toBe(860)
    for (const { offset } of scale.ticks) {
      expect(offset).toBeGreaterThanOrEqual(0)
      expect(offset).toBeLessThanOrEqual(860)
    }
  })

  test("a tick's label is the longitude under it", () => {
    const { ticks } = insetScaleTicks(horizontal)!
    expect(ticks.length).toBeGreaterThan(1)
    for (const { value, offset } of ticks) {
      // pixel 0 of the edge is -124, pixel 1000 is -122
      const px = offset + horizontal.insetStart
      expect(-124 + (2 * px) / 1000).toBeCloseTo(value, 6)
    }
  })

  test("a tick's label is the latitude under it (Web Mercator)", () => {
    // top of the map is north; latitude is not linear in pixels
    const vertical = {
      min: 50,
      max: 45,
      totalPx: 900,
      insetStart: 122,
      insetEnd: 180,
      isHorizontal: false,
    }
    const mercator = (lat: number) =>
      Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))
    const { ticks } = insetScaleTicks(vertical)!
    expect(ticks.length).toBeGreaterThan(1)
    for (const { value, offset } of ticks) {
      const px = offset + vertical.insetStart
      const y = mercator(50) + ((mercator(45) - mercator(50)) * px) / 900
      const latitudeAtPixel = (Math.atan(Math.exp(y)) * 360) / Math.PI - 90
      expect(Math.abs(latitudeAtPixel - value)).toBeLessThan(0.01)
      expect(offset).toBeGreaterThanOrEqual(0)
      expect(offset).toBeLessThanOrEqual(900 - 122 - 180)
    }
  })

  test("is hidden when less than the minimum length is free", () => {
    expect(
      insetScaleTicks({ ...horizontal, totalPx: 259, insetStart: 70, insetEnd: 70 })
    ).toBeNull()
    expect(
      insetScaleTicks({
        ...horizontal,
        totalPx: SCALE_MIN_LENGTH_PX + 140,
      })
    ).not.toBeNull()
  })

  test("uses fewer ticks on a short scale", () => {
    const short = insetScaleTicks({ ...horizontal, totalPx: 340 })!
    const long = insetScaleTicks(horizontal)!
    expect(short.tickCount).toBe(2)
    expect(long.tickCount).toBe(4)
    expect(short.ticks.length).toBeLessThanOrEqual(long.ticks.length)
  })
})
