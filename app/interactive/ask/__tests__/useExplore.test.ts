import { expect, test } from "vitest"

import { driftsNear } from "../useExplore"
import type { DriftHours } from "../useScene"

const HOUR_MS = 3_600_000
const HOURS = 10
const SPOT = { lat: 46.95, lng: -124, radiusMeters: 1500, water: "Grays" }

/** Drifters that go east along the spot's latitude, 0.02° an hour */
const eastwards = (starts: number[], north = 0): DriftHours => ({
  set: {
    times: Array.from({ length: HOURS + 1 }, (_, i) => i * HOUR_MS),
    lon: starts.map((start) =>
      Float32Array.from({ length: HOURS + 1 }, (_, i) => start + i * 0.02)
    ),
    lat: starts.map(() => new Float32Array(HOURS + 1).fill(SPOT.lat + north)),
  },
  first: 0,
  last: HOURS,
  from: 0,
})

test("drifters that come by later are shown from where they come in", () => {
  const drifts = driftsNear(eastwards([-124.1, -124.14]), SPOT, null)
  expect(drifts.map(({ hours }) => hours[0])).toEqual([5, 7])
  expect(drifts[0].path[0][0]).toBeCloseTo(-124)
})

test("those that start there are enough when there are some", () => {
  const drifts = driftsNear(
    eastwards([-124, -124, -124, -124, -124, -124.1]),
    SPOT,
    null
  )
  expect(drifts).toHaveLength(5)
  expect(drifts.every(({ hours }) => hours[0] === 0)).toBe(true)
})

test("none where none ever come near", () => {
  expect(driftsNear(eastwards([-124.1], 0.5), SPOT, null)).toEqual([])
})
