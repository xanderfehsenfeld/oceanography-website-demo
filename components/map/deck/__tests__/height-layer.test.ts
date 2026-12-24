import { WebMercatorViewport } from "@deck.gl/core"
import { describe, expect, it } from "vitest"

import { placeUnder, raisedViewport, type Raised } from "../height-layer"

const viewport = new WebMercatorViewport({
  width: 800,
  height: 600,
  longitude: -123,
  latitude: 47.5,
  zoom: 7,
  pitch: 45,
})
/** Water 20 km tall west of 123 W, bare ground east of it */
const raised: Raised = {
  top: 20_000,
  liftAt: (lng) => (lng < -123 ? 20_000 : 0),
}

describe("the pointer on raised water", () => {
  it("finds the place that is drawn under it", () => {
    const place = [-123.6, 47.4]
    const [x, y] = raisedViewport(viewport, raised).project(place)
    const [lng, lat] = placeUnder(viewport, [x, y], raised)
    expect(lng).toBeCloseTo(place[0], 2)
    expect(lat).toBeCloseTo(place[1], 2)
    // which is not where the ground is
    expect(viewport.unproject([x, y])[1]).toBeGreaterThan(place[1] + 0.05)
  })

  it("is on the ground where there is no water in front", () => {
    const [x, y] = viewport.project([-122.4, 47.4])
    const [lng, lat] = placeUnder(viewport, [x, y], raised)
    expect(lng).toBeCloseTo(-122.4, 4)
    expect(lat).toBeCloseTo(47.4, 4)
  })
})
