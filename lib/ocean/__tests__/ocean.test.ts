import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { deflateSync, gzipSync } from "node:zlib"

import { afterEach, describe, expect, it, vi } from "vitest"

import { decodeHdf5Float32Chunk, gunzipIfNeeded, unshuffle } from "../bytes"
import {
  makeColorScale,
  paintRaster,
  scalePosition,
  scaleValue,
} from "../colormap"
import { decodeBytes, decodeTable, deltaDecode, NO_DATA } from "../encoding"
import { cropNative, fetchSurfaceDay } from "../fetchers"
import { buildGrid, buildRaster, findInterval, locateCell } from "../grid"
import type { GridJson, SstAnomalyManifest } from "../types"

const smallGrid = (overrides: Partial<GridJson> = {}): GridJson => ({
  nativeShape: [5, 6],
  rowStart: 1,
  colStart: 2,
  lat: [47, 47.5, 48.5], // uneven spacing, like the model grid
  lon: [-124, -123.9, -123.5],
  regions: [],
  ...overrides,
})

describe("encoding", () => {
  it("decodes the ends of a linear encoding and treats 255 as no data", () => {
    const t = decodeTable({ min: -5, max: 5, scale: "linear" })
    expect(t[0]).toBe(-5)
    expect(t[127]).toBeCloseTo(0, 5)
    expect(t[254]).toBe(5)
    expect(t[NO_DATA]).toBeNaN()
  })

  it("decodes log1p encodings", () => {
    const t = decodeTable({ min: 0, max: 35, scale: "log1p" })
    expect(t[0]).toBe(0)
    expect(t[254]).toBeCloseTo(35, 4)
    expect(t[127]).toBeCloseTo(Math.expm1(Math.log1p(35) / 2), 4)
  })

  it("undoes delta encoding for each series independently", () => {
    const series = [
      [10, 12, 11, 255, 0],
      [200, 3, 3, 4, 250],
    ]
    const deltas = series.flatMap((s) =>
      s.map((v, i) => (i === 0 ? v : (v - s[i - 1] + 256) % 256))
    )
    expect(Array.from(deltaDecode(Uint8Array.from(deltas), 5))).toEqual(
      series.flat()
    )
  })
})

describe("bytes", () => {
  it("unshuffles HDF5 byte planes", () => {
    // two 4-byte items [1,2,3,4] and [5,6,7,8], shuffled into byte planes
    expect(
      Array.from(unshuffle(Uint8Array.from([1, 5, 2, 6, 3, 7, 4, 8]), 4))
    ).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
  })

  it("decodes a shuffled + deflated float32 chunk", async () => {
    const values = Float32Array.from([1.5, -2.25, 1e20, 13.125])
    const bytes = new Uint8Array(values.buffer)
    const shuffled = new Uint8Array(bytes.length)
    const n = values.length
    for (let i = 0; i < n; i++)
      for (let b = 0; b < 4; b++) shuffled[b * n + i] = bytes[i * 4 + b]
    const raw = new Uint8Array(deflateSync(shuffled)) // zlib format, like HDF5
    expect(Array.from(await decodeHdf5Float32Chunk(raw))).toEqual(
      Array.from(values)
    )
  })

  it("gunzips only when the bytes are still gzipped", async () => {
    const plain = Uint8Array.from([1, 2, 3])
    expect(
      Array.from(await gunzipIfNeeded(new Uint8Array(gzipSync(plain))))
    ).toEqual([1, 2, 3])
    expect(await gunzipIfNeeded(plain)).toBe(plain)
  })
})

describe("grid", () => {
  const grid = buildGrid(smallGrid())

  it("puts cell edges halfway between centres", () => {
    expect(Array.from(grid.latEdges)).toEqual([46.75, 47.25, 48, 49])
    expect(grid.bounds).toEqual({
      south: 46.75,
      north: 49,
      west: -124.05,
      east: -123.3,
    })
  })

  it("finds intervals, excluding values outside", () => {
    expect(findInterval([0, 1, 3], 0)).toBe(0)
    expect(findInterval([0, 1, 3], 2.9)).toBe(1)
    expect(findInterval([0, 1, 3], 3)).toBe(-1)
    expect(findInterval([0, 1, 3], -0.1)).toBe(-1)
  })

  it("locates the cell under a point", () => {
    expect(locateCell(grid, 48.1, -123.6)).toEqual({ row: 2, col: 2 })
    expect(locateCell(grid, 47.0, -124.0)).toEqual({ row: 0, col: 0 })
    expect(locateCell(grid, 50, -124)).toBeNull()
  })

  it("builds a Mercator raster that covers every cell, north row first", () => {
    const r = buildRaster(grid)
    expect(r.rowOf[0]).toBe(2)
    expect(r.rowOf[r.height - 1]).toBe(0)
    expect(new Set(r.rowOf)).toEqual(new Set([0, 1, 2]))
    expect(new Set(r.colOf)).toEqual(new Set([0, 1, 2]))
    // monotonic: north -> south, west -> east
    for (let y = 1; y < r.height; y++)
      expect(r.rowOf[y]).toBeLessThanOrEqual(r.rowOf[y - 1])
    for (let x = 1; x < r.width; x++)
      expect(r.colOf[x]).toBeGreaterThanOrEqual(r.colOf[x - 1])
  })

  it("crops a native field and turns fill values into NaN", () => {
    const native = Float32Array.from({ length: 30 }, (_, i) => i)
    native[1 * 6 + 3] = 1e20
    const out = cropNative(native, grid)
    expect(Array.from(out.slice(0, 3))).toEqual([8, NaN, 10])
    expect(Array.from(out.slice(3, 6))).toEqual([14, 15, 16])
  })
})

describe("colormap", () => {
  it("maps values onto the scale, clamped, with a log option", () => {
    const linear = makeColorScale(() => "#000000", [0, 10])
    expect(scalePosition(linear, 5)).toBe(0.5)
    expect(scalePosition(linear, -1)).toBe(0)
    expect(scalePosition(linear, 99)).toBe(1)
    const log = makeColorScale(() => "#000000", [0, 10], "log1p")
    expect(scaleValue(log, scalePosition(log, 3))).toBeCloseTo(3, 6)
  })

  it("paints no-data cells transparent and values with the scale's colours", () => {
    const grid = buildGrid(smallGrid())
    const raster = buildRaster(grid)
    const scale = makeColorScale(
      (t) => (t < 0.5 ? "#ff0000" : "#0000ff"),
      [0, 1]
    )
    const values = new Float32Array(9).fill(1)
    values[0] = NaN // south-west cell
    const out = new Uint32Array(raster.width * raster.height)
    paintRaster(values, grid, raster, scale, out)
    const sw = out[(raster.height - 1) * raster.width]
    const ne = out[raster.width - 1]
    expect(sw).toBe(0)
    expect(ne & 0xffffff).toBe(0xff0000) // blue, little-endian ABGR
  })
})

describe("fetchSurfaceDay", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("refuses to read a whole file when the server ignores Range", async () => {
    const files: Record<string, unknown> = {
      "/data/ocean/surface/manifest.json": {
        files: [{ path: "a.nc", start: "2013-01-01", days: 2 }],
        index: { temp: "index/temp.bin.gz" },
      },
      "/data/ocean/grid.json": smallGrid(),
    }
    const cancel = vi.fn()
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith(".json"))
          return new Response(JSON.stringify(files[url]))
        if (url.endsWith("temp.bin.gz"))
          return new Response(new Float64Array([0, 10, 10, 10]).buffer)
        return { ok: true, status: 200, body: { cancel }, arrayBuffer: vi.fn() }
      })
    )
    await expect(fetchSurfaceDay("temp", 1)).rejects.toThrow(/Range/)
    expect(cancel).toHaveBeenCalled()
  })
})

// Checks the browser decoding against the pipeline's own numbers, if the
// generated data is present.
const DATA = path.resolve(__dirname, "../../../public/data/ocean")
describe.skipIf(!existsSync(path.join(DATA, "sst-anomaly/manifest.json")))(
  "generated SST anomaly data",
  () => {
    it("decodes to the region means the pipeline computed", async () => {
      const manifest: SstAnomalyManifest = JSON.parse(
        readFileSync(path.join(DATA, "sst-anomaly/manifest.json"), "utf8")
      )
      const gridJson: GridJson = JSON.parse(
        readFileSync(path.join(DATA, "grid.json"), "utf8")
      )
      const cells = gridJson.lat.length * gridJson.lon.length
      const bytes = await gunzipIfNeeded(
        new Uint8Array(
          readFileSync(
            path.join(DATA, "sst-anomaly", manifest.anomaly.files[1])
          )
        )
      )
      expect(bytes.length).toBe(cells * 12)
      // February 2015 (file 1 = 2015, frame 1), whole-map mean
      const feb = decodeBytes(
        bytes.subarray(cells, cells * 2),
        manifest.anomaly.encoding
      )
      let sum = 0
      let n = 0
      for (const v of feb) {
        if (v === v) {
          sum += v
          n++
        }
      }
      const expected = manifest.regionSeries.all.anomaly[13]
      // quantization step is 0.04 °C; the mean of rounded values is far closer
      expect(Math.abs(sum / n - expected)).toBeLessThan(0.01)
    })
  }
)
