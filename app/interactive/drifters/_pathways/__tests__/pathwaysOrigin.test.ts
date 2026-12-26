import { WebMercatorViewport } from "@deck.gl/core"
import { describe, expect, test } from "vitest"

import { pathwaysOriginAt } from "@/components/map/deck/pathways-map"
import { reticuleAt, reticuleLayers } from "@/components/map/deck/reticule"
import {
  PATHWAYS_MAX_RADIUS_PX,
  PATHWAYS_MIN_RADIUS_PX,
  pathwaysRadiusPx,
} from "@/components/map/map-utils"

describe("pathwaysRadiusPx", () => {
  test("is about 36 px on a desktop map", () => {
    expect(pathwaysRadiusPx(480, 800)).toBeCloseTo(36)
  })

  test("is larger than the old 16 px search radius at every size", () => {
    for (const side of [200, 320, 480, 800, 1200, 2400])
      expect(pathwaysRadiusPx(side, side * 1.5)).toBeGreaterThan(16)
  })

  test("never drops below the minimum on small maps", () => {
    expect(pathwaysRadiusPx(320, 600)).toBe(PATHWAYS_MIN_RADIUS_PX)
    expect(PATHWAYS_MIN_RADIUS_PX).toBeGreaterThanOrEqual(28)
  })

  test("grows with the map up to a cap", () => {
    expect(pathwaysRadiusPx(560, 900)).toBeGreaterThan(
      pathwaysRadiusPx(480, 800)
    )
    expect(pathwaysRadiusPx(1920, 1080)).toBe(PATHWAYS_MAX_RADIUS_PX)
  })
})

describe("pathwaysOriginAt", () => {
  const flat = new WebMercatorViewport({
    width: 480,
    height: 800,
    longitude: -122.6,
    latitude: 47.6,
    zoom: 8,
  })
  const tilted = new WebMercatorViewport({
    width: 480,
    height: 800,
    longitude: -122.6,
    latitude: 47.6,
    zoom: 8,
    pitch: 45,
  })

  test.each([
    ["flat", flat],
    ["tilted", tilted],
  ])(
    "the search radius is the radius of the ring drawn (%s map)",
    (_, viewport) => {
      const origin = pathwaysOriginAt(viewport, 200, 500)!
      const radiusPx = pathwaysRadiusPx(viewport.width, viewport.height)
      expect(origin.radiusPx).toBe(radiusPx)
      // same circle as a reticule placed there with that size
      expect(origin).toMatchObject(reticuleAt(viewport, 200, 500, radiusPx)!)

      // and it is what the ring layer is drawn with
      const circle = reticuleLayers(origin, false, "metric").find(
        (layer) => layer.id === "reticule-circle"
      )!
      expect(circle.props).toMatchObject({
        getRadius: origin.radiusMeters,
        radiusUnits: "meters",
        data: [[origin.longitude, origin.latitude]],
      })
    }
  )

  test("the ring's ground radius spans radiusPx on screen", () => {
    const origin = pathwaysOriginAt(flat, 240, 400)!
    const metersPerDegreeLng =
      111320 * Math.cos((origin.latitude * Math.PI) / 180)
    const [x] = flat.project([
      origin.longitude + origin.radiusMeters / metersPerDegreeLng,
      origin.latitude,
    ])
    expect(x - 240).toBeCloseTo(origin.radiusPx, 0)
  })

  test("remembers the screen point, for the movement threshold", () => {
    expect(pathwaysOriginAt(flat, 123, 456)).toMatchObject({ x: 123, y: 456 })
  })
})
