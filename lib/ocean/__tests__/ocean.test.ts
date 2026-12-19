import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { deflateSync, gzipSync } from "node:zlib"

import { afterEach, describe, expect, it, vi } from "vitest"

import { decodeHdf5Float32Chunk, gunzipIfNeeded, unshuffle } from "../bytes"
import { cropChunk } from "../chunk"
import { makeColorScale, scalePosition, scaleValue } from "../colormap"
import { decodeBytes, decodeTable, deltaDecode, NO_DATA } from "../encoding"
import { fetchSurfaceDay, OCEAN_DATA_BASE } from "../fetchers"
import {
  buildIndexLookups,
  cellCoordinate,
  GPU_NO_DATA,
  toGpuValues,
} from "../field-texture"
import { buildGrid, findInterval, locateCell, nearestDataCell } from "../grid"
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

  it("snaps to the nearest cell with data, within reach", () => {
    const wet = (c: { row: number; col: number }) => c.row === 0 && c.col === 0
    // (row 1, col 1) is dry; the wet cell is one step away diagonally
    expect(nearestDataCell(grid, 47.5, -123.9, wet, 1)).toEqual({
      row: 0,
      col: 0,
    })
    // (row 2, col 0) is two rows away: out of reach 1, within reach 2
    expect(nearestDataCell(grid, 48.5, -124, wet, 1)).toBeNull()
    expect(nearestDataCell(grid, 48.5, -124, wet, 2)).toEqual({
      row: 0,
      col: 0,
    })
    // the reach is round: the far corner is too far even at reach 2
    expect(nearestDataCell(grid, 48.5, -123.5, wet, 2)).toBeNull()
    expect(nearestDataCell(grid, 60, -123.5, wet, 2)).toBeNull()
  })

  it("crops a native field and turns fill values into NaN", () => {
    const native = Float32Array.from({ length: 30 }, (_, i) => i)
    native[1 * 6 + 3] = 1e20
    const out = cropChunk(native, {
      url: "",
      offset: 0,
      size: 0,
      nativeCols: grid.nativeShape[1],
      rowStart: grid.rowStart,
      colStart: grid.colStart,
      rows: grid.rows,
      cols: grid.cols,
    })
    expect(Array.from(out.slice(0, 3))).toEqual([8, NaN, 10])
    expect(Array.from(out.slice(3, 6))).toEqual([14, 15, 16])
  })
})

describe("field textures", () => {
  const grid = buildGrid(smallGrid())

  it("gives cell centres the coordinate index + 0.5, between and beyond them", () => {
    const centres = [10, 20, 40]
    expect(cellCoordinate(centres, 10)).toBe(0.5)
    expect(cellCoordinate(centres, 20)).toBe(1.5)
    expect(cellCoordinate(centres, 30)).toBe(2)
    expect(cellCoordinate(centres, 40)).toBe(2.5)
    // outside the centres it extends the end cells, within 0..n
    expect(cellCoordinate(centres, 5)).toBe(0)
    expect(cellCoordinate(centres, 50)).toBe(3)
    expect(cellCoordinate(centres, 1000)).toBe(3)
  })

  it("builds lookups that agree with locateCell across the map", () => {
    const { size, col, row } = buildIndexLookups(grid, 64)
    const { west, east, south, north } = grid.bounds
    expect(col[0]).toBeCloseTo(0, 5) // west edge
    expect(col[size - 1]).toBeCloseTo(grid.cols, 5)
    // rows are spaced in Web Mercator, the cell edges in latitude: nearly equal
    expect(row[0]).toBeCloseTo(grid.rows, 2) // first knot is the north edge
    expect(row[size - 1]).toBeCloseTo(0, 2)
    for (let k = 1; k < size - 1; k++) {
      const t = k / (size - 1)
      const lng = west + t * (east - west)
      const cell = locateCell(grid, (south + north) / 2, lng)
      // the same cell, give or take a knot that lands on a cell edge
      expect(Math.abs(Math.floor(col[k]) - cell!.col)).toBeLessThanOrEqual(1)
      expect(col[k]).toBeGreaterThanOrEqual(col[k - 1])
      expect(row[k]).toBeLessThanOrEqual(row[k - 1])
    }
  })

  it("replaces NaN with the GPU's no-data value", () => {
    const out = toGpuValues(Float32Array.from([1.5, NaN, -2]))
    expect(Array.from(out)).toEqual([1.5, Math.fround(GPU_NO_DATA), -2])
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

  it("packs colours as RGBA bytes for the GPU", () => {
    const scale = makeColorScale(
      (t) => (t < 0.5 ? "#ff0000" : "#0000ff"),
      [0, 1]
    )
    const bytes = new Uint8Array(scale.lut.buffer)
    expect(Array.from(bytes.slice(0, 3))).toEqual([255, 0, 0])
    expect(Array.from(bytes.slice(255 * 4, 255 * 4 + 3))).toEqual([0, 0, 255])
    expect(bytes[3]).toBeGreaterThan(200) // nearly opaque
  })
})

describe("fetchSurfaceDay", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("refuses to read a whole file when the server ignores Range", async () => {
    const files: Record<string, unknown> = {
      [`${OCEAN_DATA_BASE}/surface/manifest.json`]: {
        files: [{ path: "a.nc", start: "2013-01-01", days: 2 }],
        index: { temp: "index/temp.bin.gz" },
      },
      [`${OCEAN_DATA_BASE}/grid.json`]: smallGrid(),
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
