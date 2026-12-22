import { WebMercatorViewport } from "@deck.gl/core"
import { describe, expect, test } from "vitest"

import { viewOfBounds } from "../deck-map"
import { heldZooms, holdView, keepWestOf } from "../hold-view"

const PUGET_SOUND = { west: -123.6, south: 47, east: -122, north: 49 }
const boundsOf = (
  view: { longitude: number; latitude: number; zoom: number },
  size: { width: number; height: number }
) => new WebMercatorViewport({ ...size, ...view }).getBounds()

describe("a map held to an area", () => {
  // As narrow as the area, and much wider
  test.each([
    { width: 376, height: 720 },
    { width: 1100, height: 720 },
  ])("never shows past the whole view ($width px wide)", (size) => {
    const home = viewOfBounds(PUGET_SOUND, size, 20)
    const [west, south, east, north] = boundsOf(home, size)
    for (const zoom of [home.zoom - 2, home.zoom + 0.5, home.zoom + 9])
      for (const [longitude, latitude] of [
        [-130, 40],
        [-110, 55],
        [-122.5, 47.6],
      ]) {
        const held = holdView({ longitude, latitude, zoom }, home, size)
        const [w, s, e, n] = boundsOf(held, size)
        expect(w).toBeGreaterThanOrEqual(west - 1e-6)
        expect(s).toBeGreaterThanOrEqual(south - 1e-6)
        expect(e).toBeLessThanOrEqual(east + 1e-6)
        expect(n).toBeLessThanOrEqual(north + 1e-6)
      }
  })

  test("a wider map shows the same north and south, and more to the sides", () => {
    const narrow = { width: 376, height: 720 }
    const wide = { width: 1100, height: 720 }
    const [w0, s0, e0, n0] = boundsOf(
      viewOfBounds(PUGET_SOUND, narrow, 20),
      narrow
    )
    const [w1, s1, e1, n1] = boundsOf(viewOfBounds(PUGET_SOUND, wide, 20), wide)
    expect(s1).toBeCloseTo(s0, 1)
    expect(n1).toBeCloseTo(n0, 1)
    expect(n1).toBeCloseTo(PUGET_SOUND.north, 5)
    expect(w1).toBeLessThan(w0)
    expect(e1).toBeGreaterThan(e0)
  })

  test("a very wide one stops at the basemap's eastern edge", () => {
    const region = { west: -127.19, south: 44.21, east: -122, north: 51.78 }
    const size = { width: 900, height: 720 }
    const view = viewOfBounds(region, size, 20)
    const [west, , east] = boundsOf(keepWestOf(view, size.width, -118.48), size)
    expect(east).toBeCloseTo(-118.48, 5)
    expect(west).toBeLessThan(region.west)
    // Where there is basemap enough it stays centred
    expect(keepWestOf(view, 400, -118.48)).toEqual(view)
  })

  test("leaves a view that is within alone, to the digit", () => {
    const size = { width: 500, height: 720 }
    const home = viewOfBounds(PUGET_SOUND, size, 20)
    const view = { longitude: -122.61, latitude: 47.93, zoom: home.zoom + 1.7 }
    expect(holdView(view, home, size)).toEqual(view)
  })

  test("zooms in some way, but not to the model's cells", () => {
    const at = { longitude: -123, latitude: 47 }
    expect(heldZooms({ ...at, zoom: 6 })).toEqual({ minZoom: 6, maxZoom: 9 })
    expect(heldZooms({ ...at, zoom: 10 })).toEqual({ minZoom: 10, maxZoom: 12 })
  })
})
