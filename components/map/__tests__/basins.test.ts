import { readFileSync } from "fs"
import path from "path"

import { describe, expect, test } from "vitest"

import { decodeRegions, regionAt } from "@/lib/places/regions"

import { BASIN_AREAS, basinAreaAt, basinAreaOf } from "../basins"

const file = readFileSync(
  path.join(process.cwd(), "public/data/water-regions.bin")
)
const grid = decodeRegions(new Uint8Array(file).buffer)

test("the region data has every area", () => {
  const found = new Set(grid.regions.map((r) => basinAreaOf(r)?.id))
  for (const area of BASIN_AREAS) expect(found).toContain(area.id)
})

test("the Narrows are not South Sound, and the straits outside are nothing", () => {
  const areaOf = (name: string) =>
    basinAreaOf(grid.regions.find((r) => r.name === name)!)?.name ?? null
  expect(areaOf("Tacoma Narrows")).toBe("Tacoma Narrows")
  expect(areaOf("Carr Inlet")).toBe("South Sound")
  expect(areaOf("Elliott Bay")).toBe("Main Basin")
  expect(areaOf("Haro Strait")).toBeNull()
  expect(basinAreaOf(null)).toBeNull()
})

describe("the outlines", () => {
  // Every named water within the figure, sampled about every 500 m
  const samples: {
    name: string
    lng: number
    lat: number
    own: string | null
  }[] = []
  for (let lat = 47; lat < 48.45; lat += 0.005)
    for (let lng = -123.22; lng < -122.14; lng += 0.007) {
      const region = regionAt(grid, lng, lat, 0)
      if (region)
        samples.push({
          name: region.name,
          lng,
          lat,
          own: basinAreaOf(region)?.id ?? null,
        })
    }

  test.each(BASIN_AREAS)("$name holds its own water", ({ id }) => {
    const own = samples.filter((sample) => sample.own === id)
    const held = own.filter(({ lng, lat }) => basinAreaAt(lng, lat)?.id === id)
    expect(own.length).toBeGreaterThan(5)
    // Between two outlines is a gap, so a few points at the ends are in none:
    // many of the Narrows' 60, next to none of Main Basin's 3000
    expect(own.length - held.length).toBeLessThan(
      Math.max(10, own.length * 0.02)
    )
  })

  test("hardly any water is inside another area's outline", () => {
    const wrong = samples.filter(({ lng, lat, own }) => {
      const at = basinAreaAt(lng, lat)
      return at && at.id !== own
    })
    expect(wrong.length / samples.length).toBeLessThan(0.01)
  })
})
