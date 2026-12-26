import { describe, expect, test } from "vitest"

import type { Scene } from "../scenes"
import { forecastRound, levelNow, roughDepth } from "../SceneView"
import type { useScene } from "../useScene"

const START = "2026-01-01T00:00:00Z"
const scene = {
  layer: "tide",
  tide: { where: "Elliott Bay", start: START, metres: [0, 1, 1, null] },
} as unknown as Scene
const at = (hour: number | null) =>
  ({
    time: hour === null ? null : Date.parse(START) + hour * 3_600_000,
  }) as ReturnType<typeof useScene>

describe("levelNow", () => {
  test("is in feet, with the way it goes", () => {
    expect(levelNow(scene, at(0.5), "imperial")).toBe("+1.6 ft, rising")
    expect(levelNow(scene, at(1), "imperial")).toBe("+3.3 ft")
    expect(levelNow(scene, at(1), "metric")).toBe("+1.00 m")
  })

  test("is nothing where the level is not known", () => {
    expect(levelNow(scene, at(3), "imperial")).toBeNull()
    expect(levelNow(scene, at(null), "imperial")).toBeNull()
    expect(
      levelNow({ ...scene, tide: undefined }, at(1), "imperial")
    ).toBeNull()
  })
})

test("roughDepth has no more digits than are known", () => {
  expect(roughDepth(3080, "metric")).toBe("about 3,100 m")
  expect(roughDepth(3080, "imperial")).toBe("about 10,000 ft")
  expect(roughDepth(266, "metric")).toBe("about 270 m")
  expect(roughDepth(266, "imperial")).toBe("about 870 ft")
})

test("forecastRound is the drifters' own forecast, past the end of the tide's", () => {
  const start = Date.parse(START)
  const hour = (n: number) => new Date(start + n * 3_600_000).toISOString()
  const times = [2, 6].map((n) => start + n * 3_600_000)
  const stage = { driftHours: { set: { times } } } as ReturnType<
    typeof useScene
  >
  const drifters = { ...scene, layer: "drifters" } as Scene
  const played = (from: number, to: number) => ({
    ...drifters,
    from: hour(from),
    to: hour(to),
  })
  expect(forecastRound(played(3, 6), stage)).toEqual(times)
  expect(forecastRound(played(2, 6), stage)).toBeNull()
})
