import { decodeHdf5Float32Chunk } from "./bytes"

const FILL_THRESHOLD = 1e10

/** Everything needed to read one day of one variable, safe to post to a worker. */
export interface ChunkRequest {
  /** absolute or root-relative URL of the model's NetCDF file */
  url: string
  offset: number
  size: number
  /** where the site's grid sits in the model's full grid */
  nativeCols: number
  rowStart: number
  colStart: number
  rows: number
  cols: number
}

/** Crop a full model-grid field to the site's grid; fill values -> NaN. */
export function cropChunk(
  native: Float32Array,
  { nativeCols, rowStart, colStart, rows, cols }: ChunkRequest
): Float32Array {
  const out = new Float32Array(rows * cols)
  for (let r = 0; r < rows; r++) {
    const src = (r + rowStart) * nativeCols + colStart
    const dst = r * cols
    for (let c = 0; c < cols; c++) {
      const v = native[src + c]
      out[dst + c] = Math.abs(v) > FILL_THRESHOLD ? NaN : v
    }
  }
  return out
}

/**
 * Fetch one day's compressed chunk (~1.1 MB) with an HTTP range request and
 * decode it. Runs in a Web Worker when there is one (see surface-decoder.ts).
 */
export async function loadChunk(
  request: ChunkRequest,
  signal?: AbortSignal
): Promise<Float32Array> {
  const { url, offset, size } = request
  const res = await fetch(url, {
    headers: { Range: `bytes=${offset}-${offset + size - 1}` },
    signal,
  })
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`)
  if (res.status !== 206) {
    // Without range support this would download a 13-17 GB file.
    void res.body?.cancel()
    throw new Error(`Range requests are not supported by ${url}`)
  }
  const raw = new Uint8Array(await res.arrayBuffer())
  return cropChunk(await decodeHdf5Float32Chunk(raw), request)
}
