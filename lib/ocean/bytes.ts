/**
 * Byte-level helpers for the ocean data files.
 */

const isGzip = (b: Uint8Array) => b.length > 2 && b[0] === 0x1f && b[1] === 0x8b

/** Decompress with the browser's built-in DecompressionStream. */
export async function decompress(
  bytes: Uint8Array,
  format: "gzip" | "deflate"
): Promise<Uint8Array> {
  const body = new Response(bytes as BodyInit).body
  if (!body) throw new Error("ReadableStream unavailable")
  const stream = body.pipeThrough(new DecompressionStream(format))
  return new Uint8Array(await new Response(stream).arrayBuffer())
}

/**
 * Our *.bin.gz files are gzip-compressed. Some hosts serve .gz files with
 * Content-Encoding: gzip, in which case the browser has already unzipped
 * them, so only decompress if the gzip magic bytes are still there.
 */
export async function gunzipIfNeeded(bytes: Uint8Array): Promise<Uint8Array> {
  return isGzip(bytes) ? decompress(bytes, "gzip") : bytes
}

/**
 * Undo HDF5's shuffle filter: the filter stores byte 0 of every element,
 * then byte 1 of every element, and so on.
 */
export function unshuffle(bytes: Uint8Array, itemSize: number): Uint8Array {
  const n = Math.floor(bytes.length / itemSize)
  const out = new Uint8Array(n * itemSize)
  for (let b = 0; b < itemSize; b++) {
    const plane = b * n
    for (let i = 0; i < n; i++) out[i * itemSize + b] = bytes[plane + i]
  }
  return out
}

/**
 * Decode one day of a cas7 surface field: an HDF5 chunk compressed with the
 * shuffle and deflate (zlib) filters, holding little-endian float32 values.
 * Same steps as decode_chunk in pipeline/oceanpipe/surface.py.
 */
export async function decodeHdf5Float32Chunk(
  raw: Uint8Array
): Promise<Float32Array> {
  const inflated = await decompress(raw, "deflate")
  const bytes = unshuffle(inflated, 4)
  // DataView keeps this correct on big-endian machines too.
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const out = new Float32Array(bytes.byteLength / 4)
  for (let i = 0; i < out.length; i++) out[i] = view.getFloat32(i * 4, true)
  return out
}
