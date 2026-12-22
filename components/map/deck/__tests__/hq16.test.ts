import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { deflateSync } from "node:zlib"
import { describe, expect, test } from "vitest"

import { decodeHq16, decodeHq16Raw } from "../hq16"

// Written by encode_hq16 in tiles/terrain/build_terrain.py, so the decoder is
// checked against the build's own output
const fromBuild = (base64: string) =>
  new Uint8Array(Buffer.from(base64, "base64"))

describe("decodeHq16", () => {
  test("reads the build's tiles exactly, depths and peaks included", async () => {
    const tile = await decodeHq16(
      fromBuild("eNrzCGRkYmH4xcDCprjW5qvhOt1PYUwTGbaYMjAwMHd2gDGDHRACANwCChg=")
    )
    expect(tile.size).toBe(4)
    expect(Array.from(tile.heights)).toEqual([
      0.5, 1.25, -3, -120.75, 4392, 10, -0.5, -0.5, 2.25, 2.5, 2.75, 3, -2000,
      -1999.75, 7, 0.5,
    ])
  })

  test("reads a tile whose differences need three byte planes", async () => {
    const tile = await decodeHq16(
      fromBuild("eNrzCGRkZmL4xcCwf39D7a1bWxkYGBgBQHcGfw==")
    )
    expect(Array.from(tile.heights)).toEqual([4000, -3000, -3000, 4000])
  })

  test("rejects what is not an hq16 tile", async () => {
    await expect(decodeHq16(new Uint8Array(deflateSync(Buffer.from("PNG"))))).rejects.toThrow("hq16")
    // the header promises more than the file holds
    expect(() => decodeHq16Raw(new Uint8Array([0x48, 0x51, 1, 2, 4, 0, 250, 0, 1, 2]))).toThrow("too short")
  })

  // A local build of the tile set (tiles/terrain/out), when there is one
  const tiles = path.resolve(__dirname, "../../../../tiles/terrain/out/13")
  test.skipIf(!existsSync(tiles))("reads the real tiles", async () => {
    const x = readdirSync(tiles)[0]
    const file = path.join(tiles, x, readdirSync(path.join(tiles, x))[0])
    const tile = await decodeHq16(new Uint8Array(readFileSync(file)))
    expect(tile.size).toBe(256)
    // every height on the tile set's 0.25 m grid, and on Earth
    for (const h of tile.heights) {
      expect(Number.isInteger(h * 4)).toBe(true)
      expect(h).toBeGreaterThan(-5000)
      expect(h).toBeLessThan(4500)
    }
  })
})
