import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { gzipSync } from "node:zlib"

import { afterEach, describe, expect, it, vi } from "vitest"

import { SURFACE_VARIABLES } from "@/app/interactive/ocean/surface/variables"

import { makeColorScale, scalePosition, sequential } from "../colormap"
import { decodeTable, NO_DATA } from "../encoding"
import {
  expandFrame,
  loadFrameMonth,
  monthOfDay,
  undeltaFrames,
} from "../surface-frames"
import { SurfaceFrames } from "../surface-frames-loader"
import type { FrameMonth, SurfaceFramesManifest } from "../types"

const MONTHS: FrameMonth[] = [
  { id: "2013-01", day: 0, days: 31 },
  { id: "2013-02", day: 31, days: 28 },
  { id: "2013-03", day: 59, days: 31 },
]

/** byte -> the byte's own number, 255 -> NaN */
const IDENTITY = decodeTable({ min: 0, max: 254, scale: "linear" })

describe("monthOfDay", () => {
  it("finds the month a day is in", () => {
    expect(monthOfDay(MONTHS, 0)?.id).toBe("2013-01")
    expect(monthOfDay(MONTHS, 30)?.id).toBe("2013-01")
    expect(monthOfDay(MONTHS, 31)?.id).toBe("2013-02")
    expect(monthOfDay(MONTHS, 89)?.id).toBe("2013-03")
  })

  it("has no month for a day outside the record", () => {
    expect(monthOfDay(MONTHS, -1)).toBeNull()
    expect(monthOfDay(MONTHS, 90)).toBeNull()
  })
})

describe("month files", () => {
  afterEach(() => vi.unstubAllGlobals())

  // Three days of four cells, as the pipeline stores them: the first day,
  // then each day's change from the one before, mod 256.
  const days = [
    [10, 250, NO_DATA, 0],
    [12, 3, NO_DATA, 0],
    [11, 3, NO_DATA, 254],
  ]
  const stored = Uint8Array.from(
    days.flatMap((d, i) =>
      d.map((v, c) => (i === 0 ? v : (v - days[i - 1][c] + 256) % 256))
    )
  )

  it("undoes the day-to-day deltas, wrapping at 256", () => {
    expect(Array.from(undeltaFrames(stored.slice(), 4))).toEqual(days.flat())
  })

  it("fetches, unzips and decodes a month", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(gzipSync(stored)))
    )
    const bytes = await loadFrameMonth("/frames/temp/2013-01.bin.gz", 4, true)
    expect(Array.from(bytes)).toEqual(days.flat())
  })

  it("fails when the file is not there", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("no", { status: 404 }))
    )
    await expect(loadFrameMonth("/missing.bin.gz", 4, true)).rejects.toThrow(
      /404/
    )
  })
})

describe("expandFrame", () => {
  /** What the pipeline does: the mean of each 2 x 2 block's water cells. */
  const halve = (full: number[][]) => {
    const rows = full.length / 2
    const cols = full[0].length / 2
    const out = new Uint8Array(rows * cols)
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const block = [
          full[2 * r][2 * c],
          full[2 * r][2 * c + 1],
          full[2 * r + 1][2 * c],
          full[2 * r + 1][2 * c + 1],
        ].filter((v) => v === v)
        out[r * cols + c] = block.length
          ? Math.round(block.reduce((a, b) => a + b, 0) / block.length)
          : NO_DATA
      }
    }
    return out
  }

  it("puts a field that varies evenly back where it was: no half-cell shift", () => {
    // 8 x 8 cells; values rise by 4 a row and 8 a column
    const full = Array.from({ length: 8 }, (_, r) =>
      Array.from({ length: 8 }, (_, c) => 20 + 4 * r + 8 * c)
    )
    const out = expandFrame(halve(full), [4, 4], [8, 8], IDENTITY)
    // Exact away from the edge; the outermost cells have no neighbour
    // beyond them and take their own block's mean.
    for (let r = 1; r < 7; r++) {
      for (let c = 1; c < 7; c++) {
        expect(out[r * 8 + c]).toBeCloseTo(full[r][c], 4)
      }
    }
    expect(out[0]).toBeCloseTo((full[0][0] + full[1][1]) / 2, 4)
  })

  it("keeps land as no data and leaves it out of its neighbours", () => {
    // coarse 2 x 2: water 100 | land, water 200 | water 60
    const coarse = Uint8Array.from([100, NO_DATA, 200, 60])
    const out = expandFrame(coarse, [2, 2], [4, 4], IDENTITY)
    // the land block's four cells
    for (const i of [2, 3, 6, 7]) expect(out[i]).toBeNaN()
    // beside the land block, on the far side from the water below: its own value
    expect(out[1]).toBe(100)
    // the corner nearest the other three: the land is left out of the weights
    expect(out[5]).toBeCloseTo((9 * 100 + 3 * 200 + 60) / 13, 4)
    // no cell of a water block is ever no data
    for (const i of [0, 1, 4, 5, 8, 9, 10, 11, 12, 13, 14, 15]) {
      expect(out[i]).not.toBeNaN()
    }
  })

  it("handles a grid with an odd number of rows and columns", () => {
    const coarse = Uint8Array.from([10, 20, 30, 40])
    const out = expandFrame(coarse, [2, 2], [3, 3], IDENTITY)
    expect(out.length).toBe(9)
    expect(out[0]).toBe(10)
    expect(out[8]).toBeCloseTo((9 * 40 + 3 * 30 + 3 * 20 + 10) / 16, 4)
  })
})

describe("quantization", () => {
  it("has steps too small to show as bands in the default colours", () => {
    for (const v of SURFACE_VARIABLES) {
      // the encodings of backend/oceanpipe/surface.py
      const encoding = {
        temp: { min: -1, max: 25, scale: "linear" as const },
        salt: { min: 0, max: 34, scale: "linear" as const },
        oxygen: { min: 0, max: 500, scale: "linear" as const },
        phytoplankton: { min: 0, max: 35, scale: "log1p" as const },
        NO3: { min: 0, max: 47, scale: "linear" as const },
      }[v.id]
      expect(encoding, v.id).toBeDefined()
      const table = decodeTable(encoding!)
      const scale = makeColorScale(sequential(v.ramp), v.range, v.transform)
      let widest = 0
      for (let q = 1; q < 255; q++) {
        widest = Math.max(
          widest,
          scalePosition(scale, table[q]) - scalePosition(scale, table[q - 1])
        )
      }
      // A byte's step is at most ~1% of the colour bar: a level or two of
      // an 8-bit display, where a band would need several.
      expect(widest, v.id).toBeLessThan(0.0125)
    }
  })
})

describe("SurfaceFrames", () => {
  const manifest = (months: string[] = ["2013-01", "2013-02"]) =>
    ({
      title: "",
      model: "",
      start: "2013-01-01",
      dayCount: 90,
      factor: 2,
      shape: [1, 2],
      fullShape: [2, 4],
      layout: "day-major",
      delta: true,
      path: "{var}/{month}.bin.gz",
      months: MONTHS,
      variables: {
        temp: { encoding: { min: 0, max: 254, scale: "linear" }, months },
      },
    }) satisfies SurfaceFramesManifest

  /** A month whose day `d` (of the record) holds [d, d + 100] */
  const monthBytes = (month: FrameMonth) =>
    Uint8Array.from(
      Array.from({ length: month.days }, (_, i) => [
        month.day + i,
        month.day + i + 100,
      ]).flat()
    )
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

  it("answers null while a month loads, then the same array for a day", async () => {
    const load = vi.fn(async (_v: string, m: FrameMonth) => monthBytes(m))
    const frames = new SurfaceFrames(manifest(), load)
    expect(frames.frame("temp", 40)).toBeNull()
    expect(frames.frame("temp", 41)).toBeNull()
    expect(load).toHaveBeenCalledTimes(1)
    expect(load.mock.calls[0][1].id).toBe("2013-02")
    await settle()

    const field = frames.frame("temp", 40) as Float32Array
    expect(field).toBeInstanceOf(Float32Array)
    expect(Array.from(field.slice(0, 4))).toEqual([40, 65, 115, 140])
    expect(frames.frame("temp", 40)).toBe(field)
    expect(frames.frame("temp", 41)).not.toBe(field)
    expect(frames.frame("temp", 40)).toBe(field)
    expect(load).toHaveBeenCalledTimes(1)
  })

  it("has an error for a day outside the record", () => {
    const load = vi.fn(async (_v: string, m: FrameMonth) => monthBytes(m))
    expect(new SurfaceFrames(manifest(), load).frame("temp", 90)).toBe("error")
    expect(load).not.toHaveBeenCalled()
  })

  it("reports a month that fails to load once, then tries again", async () => {
    const load = vi.fn(async (_v: string, m: FrameMonth) => monthBytes(m))
    load.mockRejectedValueOnce(new Error("404"))
    const frames = new SurfaceFrames(manifest(), load)
    expect(frames.frame("temp", 3)).toBeNull()
    await settle()
    // Only when it is reached
    frames.prefetch("temp", 0, 3)
    expect(load).toHaveBeenCalledTimes(1)
    expect(frames.frame("temp", 3)).toBe("error")
    expect(frames.frame("temp", 3)).toBeNull()
    await settle()
    expect(frames.frame("temp", 3)).toBeInstanceOf(Float32Array)
  })

  it("prefetches each month in a span of days once", async () => {
    const load = vi.fn(async (_v: string, m: FrameMonth) => monthBytes(m))
    const frames = new SurfaceFrames(manifest(), load)
    frames.prefetch("temp", 20, 80)
    frames.prefetch("temp", 25, 85)
    expect(load.mock.calls.map((c) => c[1].id)).toEqual([
      "2013-01",
      "2013-02",
      "2013-03",
    ])
    await settle()
    expect(frames.frame("temp", 20)).toBeInstanceOf(Float32Array)
  })
})

// Checks the browser decoding against the full-resolution day, if frames
// have been generated on this machine.
const DATA = path.resolve(__dirname, "../../../public/data/ocean")
describe.skipIf(!existsSync(path.join(DATA, "surface/frames/manifest.json")))(
  "generated playback frames",
  () => {
    it("has whole months of the manifest's shape with the land in place", async () => {
      const manifest: SurfaceFramesManifest = JSON.parse(
        readFileSync(path.join(DATA, "surface/frames/manifest.json"), "utf8")
      )
      const cells = manifest.shape[0] * manifest.shape[1]
      expect(manifest.shape.map((n) => n * manifest.factor)).toEqual(
        manifest.fullShape
      )
      const [variable, { months }] = Object.entries(manifest.variables).find(
        ([, v]) => v.months.length > 0
      )!
      const month = manifest.months.find((m) => m.id === months[0])!
      vi.stubGlobal(
        "fetch",
        vi.fn(
          async (url: string) =>
            new Response(readFileSync(path.join(DATA, "surface/frames", url)))
        )
      )
      const bytes = await loadFrameMonth(
        manifest.path.replace("{var}", variable).replace("{month}", month.id),
        cells,
        manifest.delta
      )
      vi.unstubAllGlobals()
      expect(bytes.length).toBe(month.days * cells)
      // Land does not move: the same cells are no data on every day
      const first = bytes.subarray(0, cells)
      const lastDay = bytes.subarray((month.days - 1) * cells)
      let land = 0
      let moved = 0
      for (let i = 0; i < cells; i++) {
        if ((lastDay[i] === NO_DATA) !== (first[i] === NO_DATA)) moved++
        if (first[i] === NO_DATA) land++
      }
      expect(moved).toBe(0)
      expect(land / cells).toBeGreaterThan(0.3)
      expect(land / cells).toBeLessThan(0.8)
    })
  }
)
