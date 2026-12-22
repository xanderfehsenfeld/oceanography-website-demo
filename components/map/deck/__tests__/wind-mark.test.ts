import { WebMercatorViewport } from "@deck.gl/core"
import { describe, expect, it } from "vitest"

import { windOnScreen } from "../wind-mark"

const AT = { lat: 47.86, lon: -122.43 }
const map = (bearing: number) =>
  new WebMercatorViewport({
    width: 800,
    height: 600,
    latitude: AT.lat,
    longitude: AT.lon,
    zoom: 8,
    bearing,
  })

describe("the wind's arrow", () => {
  it.each([
    ["north", 0, { u: 0, v: 5 }, [0, -1]],
    ["east", 0, { u: 5, v: 0 }, [1, 0]],
    ["northeast", 0, { u: 3, v: 3 }, [Math.SQRT1_2, -Math.SQRT1_2]],
    // With east at the top of the map, a wind to the east points up
    ["east on a turned map", 90, { u: 5, v: 0 }, [0, -1]],
  ])("points %s", (_, bearing, wind, [x, y]) => {
    const [sx, sy] = windOnScreen(map(bearing), AT, wind)
    expect(sx).toBeCloseTo(x, 2)
    expect(sy).toBeCloseTo(y, 2)
  })
})
