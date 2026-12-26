import { expect, test } from "vitest"

import type { ForecastManifest } from "@/lib/ocean/forecast"

import { stepFrames } from "../useSection"

test("an hourly surface is read at the hour of the section's step", () => {
  const manifest = {
    regions: {
      full: {
        sections: { hours: [0, 4, 8] },
        series: { salt: { surface: { hours: [0, 1, 2, 3, 4, 5, 6, 7, 8] } } },
      },
    },
  } as unknown as ForecastManifest
  expect(stepFrames(manifest, "full", "salt", ["surface", "50"], 1)).toEqual([
    { region: "full", variable: "salt", level: "surface", step: 4 },
    { region: "full", variable: "salt", level: "50", step: 1 },
  ])
})
