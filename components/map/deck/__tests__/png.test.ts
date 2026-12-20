import { readdirSync, readFileSync, existsSync } from "node:fs"
import path from "node:path"
import { deflateSync } from "node:zlib"
import { describe, expect, test } from "vitest"

import { decodePng, unfilter } from "../png"
import { decodeTerrarium } from "../terrain-pipeline"

const crc = () => Buffer.alloc(4) // not checked by the decoder

function chunk(type: string, data: Buffer) {
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  return Buffer.concat([length, Buffer.from(type, "ascii"), data, crc()])
}

/** A PNG of `rows` (each a list of RGB bytes), every row with `filter` */
function makePng(rows: number[][], filter: number, splitIdat = false) {
  const width = rows[0].length / 3
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(rows.length, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const raw: number[] = []
  rows.forEach((row, y) => {
    raw.push(filter)
    row.forEach((v, i) => {
      const a = i >= 3 ? row[i - 3] : 0
      const b = y > 0 ? rows[y - 1][i] : 0
      const c = y > 0 && i >= 3 ? rows[y - 1][i - 3] : 0
      const paeth = () => {
        const p = a + b - c
        const pa = Math.abs(p - a)
        const pb = Math.abs(p - b)
        const pc = Math.abs(p - c)
        return pa <= pb && pa <= pc ? a : pb <= pc ? b : c
      }
      const predicted = [0, a, b, (a + b) >> 1, paeth()][filter]
      raw.push((v - predicted) & 255)
    })
  })
  const z = deflateSync(Buffer.from(raw))
  const idat = splitIdat
    ? [chunk("IDAT", z.subarray(0, 5)), chunk("IDAT", z.subarray(5))]
    : [chunk("IDAT", z)]
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      chunk("IHDR", ihdr),
      ...idat,
      chunk("IEND", Buffer.alloc(0)),
    ])
  )
}

const ROWS = [
  [128, 0, 0, 128, 100, 64, 127, 255, 192, 0, 1, 2],
  [130, 5, 9, 1, 2, 3, 255, 254, 253, 128, 128, 128],
  [7, 8, 9, 128, 100, 64, 0, 0, 0, 200, 100, 50],
]

describe("decodePng", () => {
  test.each([0, 1, 2, 3, 4])("filter %i gives back the exact bytes", async (filter) => {
    const png = await decodePng(makePng(ROWS, filter, filter === 4))
    expect(png).toMatchObject({ width: 4, height: 3, channels: 3 })
    expect(Array.from(png.data)).toEqual(ROWS.flat())
  })

  test("heights come out exactly", async () => {
    const png = await decodePng(makePng(ROWS, 4))
    const heights = decodeTerrarium(png.data, png.channels)
    expect(heights[0]).toBe(0)
    expect(heights[1]).toBe(100.25)
  })

  test("refuses what it cannot read", async () => {
    await expect(decodePng(new Uint8Array([1, 2, 3]))).rejects.toThrow()
    expect(() => unfilter(new Uint8Array([9, 0, 0, 0]), 1, 1, 3)).toThrow()
  })

  // The real tile set, when it is checked out next to this repository
  const tiles = path.resolve(__dirname, "../../../../../terrain-tiles/tiles/13")
  test.skipIf(!existsSync(tiles))("reads the real tiles", async () => {
    const x = readdirSync(tiles)[0]
    const file = path.join(tiles, x, readdirSync(path.join(tiles, x))[0])
    const png = await decodePng(new Uint8Array(readFileSync(file)))
    expect(png).toMatchObject({ width: 256, height: 256, channels: 3 })
    // every height on the tile set's 0.25 m grid, and on Earth
    const heights = decodeTerrarium(png.data, png.channels)
    for (const h of heights) {
      expect(h * 4).toBe(Math.round(h * 4))
      expect(Math.abs(h)).toBeLessThan(12000)
    }
  })
})
