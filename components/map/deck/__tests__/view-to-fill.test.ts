import { WebMercatorViewport } from "@deck.gl/core"
import { expect, test } from "vitest"

import { viewToFill } from "../deck-map"

const bounds = { west: -127.2, south: 44.3, east: -122.1, north: 50.9 }
const LATITUDE = 47.95

const cornersOf = (
  size: { width: number; height: number },
  covered = { right: 0, bottom: 0 }
) => {
  const view = viewToFill(bounds, LATITUDE, size, covered)
  const viewport = new WebMercatorViewport({ ...size, ...view })
  const [west, north] = viewport.unproject([0, 0])
  const [east, south] = viewport.unproject([
    size.width - covered.right,
    size.height - covered.bottom,
  ])
  return { west, north, east, south }
}

test("a wide map shows all of the width, beside what covers it", () => {
  const seen = cornersOf(
    { width: 1920, height: 1080 },
    { right: 316, bottom: 148 }
  )
  expect(seen.west).toBeCloseTo(bounds.west)
  expect(seen.east).toBeCloseTo(bounds.east)
  expect(seen.north).toBeLessThan(bounds.north)
  expect(seen.south).toBeGreaterThan(bounds.south)
})

test("a tall map shows nothing beyond the north and south", () => {
  const seen = cornersOf({ width: 1000, height: 2400 })
  expect(seen.north).toBeLessThan(bounds.north + 1e-6)
  expect(seen.south).toBeGreaterThan(bounds.south - 1e-6)
  expect(seen.west).toBeGreaterThan(bounds.west)
  expect(seen.east).toBeCloseTo(bounds.east)
})

test("a phone's map, which cannot zoom out as far, shows the east", () => {
  const seen = cornersOf({ width: 350, height: 560 }, { right: 0, bottom: 160 })
  expect(seen.east).toBeCloseTo(bounds.east)
  expect(seen.west).toBeGreaterThan(bounds.west)
})
