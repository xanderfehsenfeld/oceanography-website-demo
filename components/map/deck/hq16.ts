import { inflate } from "./png"

/**
 * The terrain tile set's own encoding from version 3 on (tiles/terrain in
 * this repository builds it; its README has the details).
 *
 * A tile is zlib-deflated bytes: "HQ", version 1, the number of byte planes
 * (2 or 3), the width (uint16, the tile is square) and the height step in
 * millimetres (uint16), then the values, one byte plane after another, low
 * bytes first. Each value is a zigzagged (0, -1, 1, -2 ... as 0, 1, 2, 3 ...)
 * entry of the heights' 2-D difference: a height in steps, minus its left and
 * upper neighbours, plus its upper-left one, with zeros beyond the edges. So
 * the heights come back as two running sums, across and down.
 *
 * About 60% of the size of the same heights as Terrarium PNGs, and, like
 * the PNG decoder, never through a canvas: the bytes are numbers.
 */

const HEADER = 8

export interface Hq16Tile {
  size: number
  heights: Float32Array
}

/** Heights in metres from an inflated hq16 tile. */
export function decodeHq16Raw(raw: Uint8Array): Hq16Tile {
  if (raw.length < HEADER || raw[0] !== 0x48 || raw[1] !== 0x51 || raw[2] !== 1)
    throw new Error("hq16: not a version 1 tile")
  const planes = raw[3]
  const size = raw[4] | (raw[5] << 8)
  const step = (raw[6] | (raw[7] << 8)) / 1000
  const n = size * size
  if ((planes !== 2 && planes !== 3) || raw.length < HEADER + planes * n)
    throw new Error("hq16: tile is too short")

  const q = new Int32Array(n)
  for (let i = 0; i < n; i++) {
    let z = raw[HEADER + i] | (raw[HEADER + n + i] << 8)
    if (planes === 3) z |= raw[HEADER + 2 * n + i] << 16
    q[i] = (z >>> 1) ^ -(z & 1)
  }
  // Running sums down the columns, then along the rows
  for (let i = size; i < n; i++) q[i] += q[i - size]
  const heights = new Float32Array(n)
  for (let y = 0; y < size; y++) {
    let sum = 0
    for (let x = 0, i = y * size; x < size; x++, i++) {
      sum += q[i]
      heights[i] = sum * step
    }
  }
  return { size, heights }
}

export async function decodeHq16(bytes: Uint8Array): Promise<Hq16Tile> {
  return decodeHq16Raw(await inflate(bytes))
}
