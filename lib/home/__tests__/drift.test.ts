import { homographyOf } from "@/scripts/home-media/camera"
import { HERO } from "@/scripts/home-media/recipes"
import { WebMercatorViewport } from "@deck.gl/core"
import { describe, expect, test } from "vitest"

import { buildDrift, driftAt, formatHour } from "../drift"
import { projectOnPicture } from "../projection"

const { camera, pitch, width, height } = HERO
const picture = {
  width,
  height,
  matrix: homographyOf({ ...camera, pitch, width, height }),
}

test("positions land where the map itself draws them", () => {
  const viewport = new WebMercatorViewport({
    latitude: camera.lat,
    longitude: camera.lng,
    zoom: camera.zoom - 1,
    pitch,
    width,
    height,
  })
  for (const [lng, lat] of [
    [-122.34, 47.6],
    [-124.7, 48.38],
    [-122.9, 47.1],
  ]) {
    const [x, y] = projectOnPicture(picture, lng, lat)
    const [u, v] = viewport.project([lng, lat])
    expect(x).toBeCloseTo(u, 1)
    expect(y).toBeCloseTo(v, 1)
  }
})

describe("drift", () => {
  const drift = buildDrift(
    [{ x: ["-123", "-122.9", "-122.8"], y: ["48", "48", "48"] }],
    picture
  )
  test("passes through the forecast's hours", () => {
    expect(drift.steps).toBe(3)
    for (const hour of [0, 1, 2])
      expect(driftAt(drift, 0, hour, 0)).toBeCloseTo(drift.xy[hour * 2], 3)
  })
  test("moves between them and stops at the ends", () => {
    const half = driftAt(drift, 0, 0.5, 0)
    expect(half).toBeGreaterThan(drift.xy[0])
    expect(half).toBeLessThan(drift.xy[2])
    expect(driftAt(drift, 0, 9, 0)).toBeCloseTo(drift.xy[4], 3)
  })
})

test("hours are read as they stand, whatever the reader's time zone", () => {
  expect(formatHour("12/20/2026 - 04PM PST")).toBe("Sun, Dec 20, 4 PM")
})
