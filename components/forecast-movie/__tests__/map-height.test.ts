import { describe, expect, it } from "vitest"

import {
  aspectOf,
  closeUpHeight,
  mapHeight,
  openingBounds,
} from "../map-height"

describe("mapHeight", () => {
  it("leaves room for the text on a laptop's screen", () => {
    expect(mapHeight(900, "beside")).toBe(410)
  })

  it("stays readable in a short window and stops growing in a tall one", () => {
    expect(mapHeight(500, "beside")).toBe(300)
    expect(mapHeight(2000, "beside")).toBe(600)
  })

  it("is shorter where the charts are below the map", () => {
    expect(mapHeight(844, "stacked")).toBeLessThan(mapHeight(844, "beside"))
  })
})

it("fits two close-ups beside the map", () => {
  expect(2 * (closeUpHeight(410) + 68) + 12).toBeLessThanOrEqual(410 + 68)
})

describe("openingBounds", () => {
  const region = { west: -127.2, south: 44.2, east: -122, north: 51.8 }

  it("fills a wider frame, around the mooring", () => {
    const frame = aspectOf(region) * 1.5
    const view = openingBounds(region, frame, 47.5)
    expect(aspectOf(view)).toBeCloseTo(frame, 5)
    expect(view.south).toBeLessThan(47.5)
    expect(view.north).toBeGreaterThan(47.5)
  })

  it("is all of the area in a frame no wider than it", () => {
    const view = openingBounds(region, aspectOf(region) * 0.8, 47)
    expect(view.south).toBeCloseTo(region.south, 6)
    expect(view.north).toBeCloseTo(region.north, 6)
  })

  it("stays within the area, and crops at most half of it", () => {
    const view = openingBounds(region, 5, 44.5)
    expect(view.south).toBeCloseTo(region.south, 6)
    expect(aspectOf(view)).toBeCloseTo(2 * aspectOf(region), 5)
  })

  it("keeps the close-ups' areas in view", () => {
    const view = openingBounds(region, 5, 50, [
      { west: -127, south: 47.2, east: -124, north: 49.8 },
      { west: -126.5, south: 44.2, east: -123.5, north: 45.8 },
    ])
    expect(view.south).toBeCloseTo(44.2, 6)
    expect(view.north).toBeCloseTo(49.8, 6)
  })
})
