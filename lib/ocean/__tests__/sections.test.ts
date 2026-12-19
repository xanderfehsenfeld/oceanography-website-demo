import { existsSync, readFileSync } from "node:fs"
import path from "node:path"

import { describe, expect, it } from "vitest"

import { gunzipIfNeeded } from "../bytes"
import {
  decodeUint16,
  frameMeans,
  layerAtDepth,
  nearestIndex,
  nearestStation,
  placeNear,
  readFloat32,
  smoothAlongLine,
} from "../sections"
import type { Encoding16, SectionsManifest } from "../types"

const encoding = (min: number, max: number): Encoding16 => ({
  min,
  max,
  scale: "linear",
  bytes: 2,
})

describe("section files", () => {
  it("decodes shuffled two-byte values and treats 65535 as no data", () => {
    // 0, 32767, 65534, 65535 as the pipeline writes them: low bytes, then high
    const bytes = Uint8Array.from([0x00, 0xff, 0xfe, 0xff, 0x00, 0x7f, 0xff, 0xff])
    const v = decodeUint16(bytes, encoding(-1.5, 1.5))
    expect(v[0]).toBeCloseTo(-1.5, 6)
    expect(v[1]).toBe(0) // still water stays exactly still
    expect(v[2]).toBeCloseTo(1.5, 6)
    expect(v[3]).toBeNaN()
  })

  it("reads little-endian float32 depths at any byte offset", () => {
    const buffer = new ArrayBuffer(9)
    new DataView(buffer).setFloat32(1, 12.5, true)
    new DataView(buffer).setFloat32(5, 0.25, true)
    expect(Array.from(readFloat32(new Uint8Array(buffer, 1)))).toEqual([12.5, 0.25])
  })
})

describe("section geometry", () => {
  it("finds the nearest station along the line", () => {
    const km = [0, 1, 2.5, 4, 10]
    expect(nearestIndex(km, -3)).toBe(0)
    expect(nearestIndex(km, 1.6)).toBe(1)
    expect(nearestIndex(km, 1.8)).toBe(2)
    expect(nearestIndex(km, 7.1)).toBe(4)
    expect(nearestIndex(km, 99)).toBe(4)
    expect(nearestIndex([5], 0)).toBe(0)
  })

  it("finds the layer at a depth, with each station's own layers", () => {
    // two stations, three layers, deepest first
    const depths = [90, 50, 10, 9, 5, 1]
    expect(layerAtDepth(depths, 3, 0, 80)).toBe(0)
    expect(layerAtDepth(depths, 3, 0, 25)).toBe(2)
    expect(layerAtDepth(depths, 3, 0, 35)).toBe(1)
    expect(layerAtDepth(depths, 3, 1, 8)).toBe(0)
    expect(layerAtDepth(depths, 3, 1, 0)).toBe(2)
  })

  it("finds the station nearest a point on the map", () => {
    const section = { lon: [-124, -123.5, -123], lat: [48, 48.1, 48.2] }
    const hit = nearestStation(section, -123.52, 48.1)
    expect(hit.station).toBe(1)
    expect(hit.km).toBeCloseTo(0.02 * 111.32 * Math.cos((48.1 * Math.PI) / 180), 2)
    expect(nearestStation(section, -120, 48.2).station).toBe(2)
  })

  it("names a place only when the point is close to it", () => {
    const places = [
      { name: "Sill", km: 10 },
      { name: "Basin", km: 18 },
    ]
    expect(placeNear(places, 12, 5)).toBe("Sill")
    expect(placeNear(places, 15, 5)).toBe("Basin")
    expect(placeNear(places, 30, 5)).toBeNull()
  })

  it("weights the section mean by the water each cell stands for", () => {
    // one deep station between two shallow ones; two layers each
    const section = { km: [0, 1, 2], seabed: [10, 100, 10] }
    const depths = [7.5, 2.5, 75, 25, 7.5, 2.5]
    // frame 0: uniform; frame 1: only the deep station's bottom layer is 1
    const values = Float32Array.from([3, 3, 3, 3, 3, 3, 0, 0, 1, 0, 0, 0])
    const means = frameMeans(values, 2, section, depths, 2)
    expect(means[0]).toBeCloseTo(3, 5)
    // widths 0.5, 1, 0.5 km; thicknesses 5 + 5, 50 + 50, 5 + 5 m
    expect(means[1]).toBeCloseTo(50 / (0.5 * 10 + 100 + 0.5 * 10), 5)
  })

  it("smooths along the line within each layer and each frame", () => {
    // 2 frames, 5 stations, 2 layers: a spike in layer 0 of frame 0
    const values = new Float32Array(2 * 5 * 2)
    values[2 * 2] = 16
    values.fill(4, 10) // frame 1 is uniform
    const out = smoothAlongLine(values, 5, 2)
    expect([0, 1, 2, 3, 4].map((s) => out[s * 2])).toEqual([1, 4, 6, 4, 1])
    expect([0, 1, 2, 3, 4].map((s) => out[s * 2 + 1])).toEqual([0, 0, 0, 0, 0])
    expect(Array.from(out.subarray(10))).toEqual(new Array(10).fill(4))
  })
})

// Checks the browser's decoding of the real files, if they have been
// generated: the physics a section must show whatever the month.
const DATA = path.resolve(__dirname, "../../../public/data/ocean/sections")
describe.skipIf(!existsSync(path.join(DATA, "manifest.json")))(
  "generated section data",
  () => {
    const manifest: SectionsManifest = existsSync(path.join(DATA, "manifest.json"))
      ? JSON.parse(readFileSync(path.join(DATA, "manifest.json"), "utf8"))
      : ({} as SectionsManifest)
    const load = async (file: string) =>
      gunzipIfNeeded(new Uint8Array(readFileSync(path.join(DATA, file))))

    it("has every frame of every variable, and layers that run from the sea floor up", async () => {
      const frames = manifest.monthCount + manifest.climatologyFrames
      for (const section of manifest.sections) {
        const size = section.stationCount * manifest.layers
        const depths = readFloat32(await load(section.depths))
        expect(depths.length).toBe(size)
        for (let s = 0; s < section.stationCount; s++) {
          const column = depths.subarray(s * manifest.layers, (s + 1) * manifest.layers)
          expect(column[0]).toBeLessThan(section.seabed[s])
          expect(column[manifest.layers - 1]).toBeGreaterThan(0)
          for (let k = 1; k < manifest.layers; k++)
            expect(column[k]).toBeLessThan(column[k - 1])
        }
        for (const [name, file] of Object.entries(section.files)) {
          const values = decodeUint16(
            await load(file),
            manifest.variables[name as keyof typeof section.files].encoding
          )
          expect(values.length).toBe(frames * size)
          expect(values.every((v) => v === v)).toBe(true)
        }
      }
    })

    it("is saltier at the sea floor than at the surface, and toward the ocean", async () => {
      const section = manifest.sections[0]
      const size = section.stationCount * manifest.layers
      const salt = decodeUint16(
        await load(section.files.salt),
        manifest.variables.salt.encoding
      )
      const top = manifest.layers - 1
      let oceanEnd = 0
      let headEnd = 0
      for (let m = 0; m < manifest.monthCount; m++) {
        for (let s = 0; s < section.stationCount; s++) {
          const base = m * size + s * manifest.layers
          expect(salt[base]).toBeGreaterThanOrEqual(salt[base + top] - 0.01)
        }
        oceanEnd += salt[m * size]
        headEnd += salt[m * size + (section.stationCount - 1) * manifest.layers]
      }
      expect(oceanEnd / manifest.monthCount).toBeGreaterThan(
        headEnd / manifest.monthCount + 2
      )
    })
  }
)
