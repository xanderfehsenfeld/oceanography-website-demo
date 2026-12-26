import { WebMercatorViewport } from "@deck.gl/core"
import { expect, test } from "vitest"

import { layOutSection, SECTION_LAYERS } from "@/lib/ocean/draw-section"
import { buildGrid } from "@/lib/ocean/grid"

import { curtainOrder, depthScaleOf } from "../curtain-layer"
import { viewOfFocus } from "../deck-map"
import { sectionUnder } from "../section-overlay"
import { depthZ } from "../terrain"

const grid = buildGrid({
  lat: [47, 48],
  lon: [-126, -124],
} as Parameters<typeof buildGrid>[0])
const sectionOf = (depth: number) =>
  layOutSection(
    grid,
    new Float32Array(4).fill(depth),
    ["surface", "bottom"],
    [
      [47.5, -125.5],
      [47.5, -124.5],
    ]
  )!

const size = { width: 1200, height: 800 }
const view = viewOfFocus(
  {
    bounds: { west: -125.5, east: -124.5, south: 47.5, north: 47.5 },
    points: [
      [-125.5, 47.5],
      [-124.5, 47.5],
    ],
    pitch: 58,
    bearing: 0,
  },
  size,
  { right: 300, bottom: 200 }
)
const viewport = new WebMercatorViewport({ ...size, ...view })

test("a line is level and whole in the free part of the map", () => {
  const [ax, ay] = viewport.project([-125.5, 47.5])
  const [bx, by] = viewport.project([-124.5, 47.5])
  expect(Math.abs(ay - by)).toBeLessThan(1)
  expect(ax).toBeGreaterThan(0)
  expect(bx).toBeLessThan(size.width - 300)
  expect(bx - ax).toBeGreaterThan(300)
})

test("shallow water is drawn deeper than deep water", () => {
  expect(depthScaleOf(sectionOf(20))).toBeGreaterThan(
    depthScaleOf(sectionOf(1500))
  )
  expect(depthScaleOf(sectionOf(4000))).toBeGreaterThanOrEqual(1)
})

test("the stretches furthest from the camera are drawn first", () => {
  const section = sectionOf(100)
  const last = section.km.length - 2
  // Looking east, the eastern end is the furthest; looking west, the other
  expect(curtainOrder(section, 90)[0]).toBe(last)
  expect(curtainOrder(section, -90)[0]).toBe(0)
})

test("a pixel on the curtain is a station and a depth of it", () => {
  const section = sectionOf(1000)
  const station = 100
  const layer = 12
  const z =
    depthZ(section.depths[station * SECTION_LAYERS + layer], viewport.zoom) *
    depthScaleOf(section)
  const [x, y] = viewport.project([
    section.lon[station],
    section.lat[station],
    z,
  ])
  const under = sectionUnder(viewport, section, [x, y])!
  expect(Math.abs(under.station - station)).toBeLessThanOrEqual(1)
  expect(under.layer).toBe(layer)
  expect(sectionUnder(viewport, section, [x, 5])).toBeNull()
})
