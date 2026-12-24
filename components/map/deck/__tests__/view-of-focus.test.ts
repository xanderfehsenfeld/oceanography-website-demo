import { WebMercatorViewport } from "@deck.gl/core"
import { expect, test } from "vitest"

import { viewOfFocus } from "../deck-map"

const size = { width: 1400, height: 800 }
const covered = { right: 500, bottom: 80 }
const bounds = { west: -122.6, south: 47.4, east: -122.2, north: 47.8 }

test.each([0, 42])(
  "a place is in the free part of the map, tilted %i°",
  (pitch) => {
    const view = viewOfFocus({ bounds, pitch }, size, covered)
    const [x, y] = new WebMercatorViewport({ ...size, ...view }).project([
      -122.4, 47.6,
    ])
    expect(x).toBeGreaterThan(300)
    expect(x).toBeLessThan(size.width - covered.right - 300)
    expect(y).toBeGreaterThan(200)
    expect(y).toBeLessThan(size.height - covered.bottom - 200)
  }
)

test("a map with no room left still has a view", () => {
  const view = viewOfFocus({ bounds }, { width: 200, height: 120 }, covered)
  expect(Object.values(view).every(Number.isFinite)).toBe(true)
})
