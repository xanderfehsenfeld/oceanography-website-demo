import { existsSync, readFileSync } from "node:fs"
import path from "node:path"

import { describe, expect, it } from "vitest"

import { gunzipIfNeeded } from "../bytes"
import {
  bearingOf,
  buildArrows,
  compassPoint,
  frameAt,
  interleave,
  speedField,
  velocityTable,
} from "../currents"
import { buildGrid } from "../grid"
import type { CurrentsManifest, GridJson } from "../types"

const ENCODING: CurrentsManifest["encoding"] = {
  scale: "signed-sqrt",
  max: 3,
  zero: 127,
  noData: 255,
}

describe("current bytes", () => {
  const table = velocityTable(ENCODING)

  it("decodes like the pipeline: 127 is still water, the ends are ±max", () => {
    expect(table[127]).toBe(0)
    expect(table[254]).toBeCloseTo(3, 6)
    expect(table[0]).toBeCloseTo(-3, 6)
    // one step from zero is a hundredth of a centimetre per second
    expect(table[128]).toBeCloseTo(3 / 127 ** 2, 8)
    expect(table[126]).toBeCloseTo(-3 / 127 ** 2, 8)
    expect(table[255]).toBeNaN()
  })

  it("splits a file into frames of east bytes, then north bytes", () => {
    const file = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12])
    const second = frameAt(file, 1, 3)
    expect(Array.from(second.east)).toEqual([7, 8, 9])
    expect(Array.from(second.north)).toEqual([10, 11, 12])
    expect(Array.from(interleave(second))).toEqual([7, 10, 8, 11, 9, 12])
  })

  it("computes speed, and leaves land as no data", () => {
    const frame = {
      east: Uint8Array.from([254, 127, 255]),
      north: Uint8Array.from([127, 0, 255]),
    }
    const speed = speedField(frame, table, 100)
    expect(speed[0]).toBeCloseTo(300, 3)
    expect(speed[1]).toBeCloseTo(300, 3)
    expect(speed[2]).toBeNaN()
  })
})

describe("direction", () => {
  it("names the way the water is going, clockwise from north", () => {
    expect(bearingOf(0, 1)).toBe(0)
    expect(bearingOf(1, 0)).toBe(90)
    expect(bearingOf(0, -1)).toBe(180)
    expect(bearingOf(-1, 0)).toBe(270)
    expect(compassPoint(bearingOf(0, 1))).toBe("N")
    expect(compassPoint(bearingOf(-1, 0))).toBe("W")
    expect(compassPoint(bearingOf(-1, -1))).toBe("SW")
    expect(compassPoint(bearingOf(1, 2.4))).toBe("NNE")
    expect(compassPoint(359)).toBe("N")
  })
})

describe("arrows", () => {
  const grid = buildGrid({
    nativeShape: [4, 4],
    rowStart: 0,
    colStart: 0,
    lat: [47.0, 47.1, 47.2, 47.3],
    lon: [-124.0, -123.9, -123.8, -123.7],
    regions: [],
  } as GridJson)
  const table = velocityTable(ENCODING)
  // Everything flows east except the south-west cell (land) and the
  // north-east cell (north)
  const east = new Uint8Array(16).fill(200)
  const north = new Uint8Array(16).fill(127)
  east[0] = north[0] = 255
  east[15] = 127
  north[15] = 200
  const view = { west: -124.05, east: -123.65, south: 46.95, north: 47.35 }

  it("draws a shaft and two barbs per lattice point over water", () => {
    const arrows = buildArrows(grid, { east, north }, table, view, 0.1, 1)
    // 4 x 6 lattice points fall in the view (Mercator rows are closer
    // together than 0.1 degree of latitude); one is on land
    expect(arrows.length % 3).toBe(0)
    expect(arrows.length).toBeGreaterThan(3 * 12)
    for (let i = 0; i < arrows.length; i += 3) {
      // the three segments of one arrow end at its tip
      expect(arrows.target[i * 2]).toBe(arrows.target[(i + 1) * 2])
      expect(arrows.target[i * 2]).toBe(arrows.target[(i + 2) * 2])
    }
  })

  it("points the shaft the way the water moves", () => {
    const arrows = buildArrows(grid, { east, north }, table, view, 0.1, 1)
    let eastward = 0
    let northward = 0
    for (let i = 0; i < arrows.length; i += 3) {
      const dx = arrows.target[i * 2] - arrows.source[i * 2]
      const dy = arrows.target[i * 2 + 1] - arrows.source[i * 2 + 1]
      if (dx > 0 && Math.abs(dy) < 1e-4) eastward++
      else if (dy > 0 && Math.abs(dx) < 1e-4) northward++
      else throw new Error(`arrow ${i / 3} points (${dx}, ${dy})`)
    }
    expect(eastward).toBeGreaterThan(10)
    expect(northward).toBeGreaterThan(0)
  })
})

// The pipeline's own cross-check prints these (backend/oceanpipe/currents.py,
// read face by face from the source files); cm/s east, north
const KNOWN = [
  {
    name: "Juan de Fuca, mid-strait",
    lat: 48.25,
    lon: -123.6,
    month: 7,
    east: -35.5,
    north: -5.3,
  },
  {
    name: "Washington shelf",
    lat: 47.0,
    lon: -124.6,
    month: 7,
    east: -4.8,
    north: -41.2,
  },
  {
    name: "Washington shelf",
    lat: 47.0,
    lon: -124.6,
    month: 0,
    east: -4.5,
    north: 18.5,
  },
  {
    name: "North of the Columbia",
    lat: 46.6,
    lon: -124.25,
    month: 0,
    east: 2.4,
    north: 8.3,
  },
  {
    name: "South-west of the Columbia",
    lat: 45.95,
    lon: -124.45,
    month: 7,
    east: -16.7,
    north: -22.7,
  },
]

const DATA = path.resolve(__dirname, "../../../public/data/ocean")
describe.skipIf(!existsSync(path.join(DATA, "currents/manifest.json")))(
  "generated current data",
  () => {
    const read = (name: string) => readFileSync(path.join(DATA, name))
    // Read inside the tests: vitest still runs this body when the block is
    // skipped, and the files are not there then
    const load = () => {
      const manifest: CurrentsManifest = JSON.parse(
        read("currents/manifest.json").toString()
      )
      const grid = buildGrid(JSON.parse(read("grid.json").toString()))
      return { manifest, grid, cells: grid.rows * grid.cols }
    }
    const nearest = (centres: Float64Array, v: number) => {
      let best = 0
      for (let i = 1; i < centres.length; i++)
        if (Math.abs(centres[i] - v) < Math.abs(centres[best] - v)) best = i
      return best
    }

    it("has whole frames for every month, with the same land in each", async () => {
      const { manifest, cells } = load()
      const file = await gunzipIfNeeded(
        new Uint8Array(read(`currents/${manifest.files[0]}`))
      )
      expect(file.length).toBe(manifest.framesPerFile * 2 * cells)
      const first = frameAt(file, 0, cells)
      const later = frameAt(file, 7, cells)
      for (let i = 0; i < cells; i += 97) {
        expect(first.east[i] === 255).toBe(first.north[i] === 255)
        expect(first.east[i] === 255).toBe(later.east[i] === 255)
      }
    })

    it("reads the velocities the pipeline read from the model, 2014", async () => {
      const { manifest, grid, cells } = load()
      const table = velocityTable(manifest.encoding)
      const file = await gunzipIfNeeded(
        new Uint8Array(read(`currents/${manifest.files[0]}`))
      )
      for (const point of KNOWN) {
        const frame = frameAt(file, point.month, cells)
        const k =
          nearest(grid.lat, point.lat) * grid.cols +
          nearest(grid.lon, point.lon)
        // within half a byte step, which is under 1 cm/s at these speeds
        expect(Math.abs(table[frame.east[k]] * 100 - point.east)).toBeLessThan(
          1
        )
        expect(
          Math.abs(table[frame.north[k]] * 100 - point.north)
        ).toBeLessThan(1)
      }
    })
  }
)
