import { describe, expect, test } from "vitest"

import { cellToLat, cellToLng } from "@/lib/places/regions"

import {
  decodeOutlines,
  isDrawnAt,
  isInside,
  plumeAt,
  raiseOutline,
  type Ring,
} from "../waters"

const bay = { id: "a", name: "Bay", cells: 100 }
const sea = { id: "b", name: "Sea", cells: 1_000_000 }

test("unpacks outlines into places", () => {
  const { shapes, borders, byId } = decodeOutlines({
    col0: 1000,
    row0: 2000,
    precision: 4,
    waters: [bay, sea],
    shapes: [{ water: 0, rings: [[4, 8, 4, 0, 0, 4]] }],
    borders: [{ between: [0, 1], line: [8, 8, 0, 4] }],
  })
  expect(byId.get("b")).toBe(sea)
  expect(shapes[0].water).toBe(bay)
  expect(shapes[0].polygon).toEqual([
    [
      [cellToLng(1001), cellToLat(2002)],
      [cellToLng(1002), cellToLat(2002)],
      [cellToLng(1002), cellToLat(2003)],
    ],
  ])
  expect(borders[0].between).toEqual([bay, sea])
  expect(borders[0].path[1]).toEqual([cellToLng(1002), cellToLat(2003)])
})

test("draws a small water's border only from close by", () => {
  const border = { between: [bay, sea] as [typeof bay, typeof sea], path: [] }
  // 10 cells wide: 10 px at zoom 9, 20 px at zoom 10
  expect(isDrawnAt(border, 9)).toBe(false)
  expect(isDrawnAt(border, 10)).toBe(true)
})

describe("plumes", () => {
  const square = (from: number, to: number): Ring => [
    [from, from],
    [to, from],
    [to, to],
    [from, to],
  ]
  test("a point in a hole is outside", () => {
    const polygon = [square(0, 10), square(4, 6)]
    expect(isInside(polygon, 2, 2)).toBe(true)
    expect(isInside(polygon, 5, 5)).toBe(false)
    expect(isInside(polygon, 11, 5)).toBe(false)
  })
  test("finds the river of the patch under a point", () => {
    const plume = {
      river: "Skagit River",
      salinity: 20,
      surroundings: 29,
      areaKm2: 90,
      outline: { type: "MultiPolygon" as const, coordinates: [[square(0, 1)]] },
    }
    expect(plumeAt([plume], 0.5, 0.5)?.river).toBe("Skagit River")
    expect(plumeAt([plume], 2, 0.5)).toBeNull()
  })
})

test("an outline on the raised sea is as high inland as at sea", () => {
  const line: Ring = [
    [-2, 0],
    [-1, 0],
    [1, 0],
  ]
  const { shapes, borders } = raiseOutline(
    { shapes: [{ polygon: [line] }], borders: [{ path: line }] },
    (lng) => (lng < 0 ? lng * -100 : 0)
  )
  const raised = [
    [-2, 0, 200],
    [-1, 0, 100],
    [1, 0, 150],
  ]
  expect(shapes[0].polygon[0]).toEqual(raised)
  expect(borders[0].path).toEqual(raised)
})
