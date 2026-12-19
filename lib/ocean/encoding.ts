import type { Encoding } from "./types"

/** Byte value meaning "no data" (land) in every quantized file. */
export const NO_DATA = 255

/**
 * Lookup table from a quantized byte (0..254) to its value; NO_DATA -> NaN.
 * Mirrors Encoding.decode in pipeline/oceanpipe/common.py.
 */
export function decodeTable({ min, max, scale }: Encoding): Float32Array {
  const fwd = scale === "log1p" ? Math.log1p : (v: number) => v
  const lo = fwd(min)
  const hi = fwd(max)
  const table = new Float32Array(256)
  for (let q = 0; q < 255; q++) {
    const v = lo + (q / 254) * (hi - lo)
    table[q] = scale === "log1p" ? Math.expm1(v) : v
  }
  table[NO_DATA] = NaN
  return table
}

/** Decode quantized bytes into floats (NaN for no data). */
export function decodeBytes(
  bytes: Uint8Array,
  encoding: Encoding,
  out = new Float32Array(bytes.length)
): Float32Array {
  const table = decodeTable(encoding)
  for (let i = 0; i < bytes.length; i++) out[i] = table[bytes[i]]
  return out
}

/**
 * Undo the pipeline's byte-wise delta encoding in place: each series of
 * `length` bytes holds its first value, then day-to-day changes mod 256.
 */
export function deltaDecode(bytes: Uint8Array, length: number): Uint8Array {
  for (let start = 0; start < bytes.length; start += length) {
    const end = Math.min(start + length, bytes.length)
    for (let i = start + 1; i < end; i++) {
      bytes[i] = (bytes[i - 1] + bytes[i]) & 0xff
    }
  }
  return bytes
}
