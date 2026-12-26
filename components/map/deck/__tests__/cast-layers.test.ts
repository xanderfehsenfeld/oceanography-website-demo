import { describe, expect, it } from "vitest"

import { beadOpacity, castBeads, castColumnLayers } from "../cast-layers"
import { depthZ } from "../terrain"

const casts = [
  { lng: -122.4, lat: 47.6, depths: [1, 10, 30] },
  { lng: -125, lat: 48, depths: [] },
]

describe("castColumnLayers", () => {
  const [lines, beads] = castColumnLayers({
    id: "x",
    casts,
    color: [1, 2, 3, 255],
    radius: 3,
    zoom: 9,
  })

  it("has a line down to the deepest bottle, level with the floor there", () => {
    const { getTargetPosition } = lines.props as unknown as {
      getTargetPosition: (cast: (typeof casts)[number]) => number[]
    }
    expect(getTargetPosition(casts[0])).toEqual([-122.4, 47.6, depthZ(30, 9)])
    expect(getTargetPosition(casts[1])[2]).toBe(0)
  })

  it("has a ball at every bottle", () => {
    const { data, getPosition } = beads.props as unknown as {
      data: ReturnType<typeof castBeads>
      getPosition: (bead: unknown) => number[]
    }
    expect(data.map(getPosition).map(([, , z]) => z)).toEqual(
      [1, 10, 30].map((depth) => depthZ(depth, 9))
    )
  })

  it("has only the line from far away", () => {
    expect(beads.props.visible).toBe(false)
    expect(beadOpacity(11)).toBe(0)
    expect(beadOpacity(13.5)).toBe(1)
  })

  it("gives the same balls for the same casts, at every frame", () => {
    expect(castBeads(casts)).toBe(castBeads(casts))
  })
})
