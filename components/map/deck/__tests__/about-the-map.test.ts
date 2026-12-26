import { readFileSync } from "node:fs"

import { expect, test } from "vitest"

import { landRise } from "../bathymetry"
import { reliefForZoom } from "../terrain"
import { TERRAIN_EXAGGERATION } from "../terrain-pipeline"
import { turned } from "../use-orbit"

test("the article gives the stretch that heights are drawn with", () => {
  const article = readFileSync(
    "contents/docs/aboutthemodel/about_the_map/index.mdx",
    "utf8"
  )
  const rows = [
    ...article.matchAll(
      /^\| ([\d,]+) m \|.*\| ([\d.]+) times \| ([\d.]+) times/gm
    ),
  ]
  expect(rows).toHaveLength(6)
  for (const [, metres, far, near] of rows) {
    const height = Number(metres.replace(",", ""))
    const stretch = (zoom: number) =>
      (
        (landRise(height) * TERRAIN_EXAGGERATION * reliefForZoom(zoom)) /
        height
      ).toFixed(1)
    expect([height, stretch(6), stretch(14)]).toEqual([height, far, near])
  }
})

test("the camera circles on past south", () => {
  expect(turned(0, 1000)).toBeCloseTo(3)
  expect(turned(179, 1000)).toBeCloseTo(-178)
})
