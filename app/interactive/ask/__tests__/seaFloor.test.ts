import { WebMercatorViewport } from "@deck.gl/core"
import { describe, expect, test } from "vitest"

import { depthZ } from "@/components/map/deck/terrain"

import type { Scene } from "../scenes"
import { placeOnFloor } from "../seaFloor"
import { depthOf } from "../useScene"

describe("placeOnFloor", () => {
  const viewport = new WebMercatorViewport({
    width: 800,
    height: 600,
    longitude: -122.4,
    latitude: 47.6,
    zoom: 9,
    pitch: 45,
  })
  const seen = ([lng, lat]: number[], depth: number) =>
    viewport.project([lng, lat, depthZ(depth, 9)]).slice(0, 2) as [
      number,
      number,
    ]

  test("finds the place on the floor that is under a pixel", () => {
    const place = [-122.45, 47.62]
    const found = placeOnFloor(viewport, seen(place, 200), () => 200, 4000)
    expect(found[0]).toBeCloseTo(place[0], 2)
    expect(found[1]).toBeCloseTo(place[1], 2)
  })

  test("stops at a sheet above the floor", () => {
    const place = [-122.45, 47.62]
    const found = placeOnFloor(viewport, seen(place, 30), () => 200, 4000, 30)
    expect(found[0]).toBeCloseTo(place[0], 2)
    expect(found[1]).toBeCloseTo(place[1], 2)
  })

  test("on land is the place at the map's own level", () => {
    const found = placeOnFloor(viewport, [400, 300], () => null, 4000)
    expect(found[0]).toBeCloseTo(-122.4, 3)
    expect(found[1]).toBeCloseTo(47.6, 3)
  })
})

test("depthOf says what a scene is drawn on", () => {
  const of = (layer: string, level?: string) =>
    depthOf({ layer, level } as Scene)
  expect(of("oxygen", "bottom")).toBe(Infinity)
  expect(of("temp", "30")).toBe(30)
  expect(of("temp", "surface")).toBeNull()
  expect(of("temp")).toBeNull()
  expect(of("depth")).toBe(Infinity)
  expect(of("drifters")).toBeNull()
})
