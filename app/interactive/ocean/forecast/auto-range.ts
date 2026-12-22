import { decodeTable, NO_DATA } from "@/lib/ocean/encoding"
import { cellsInBox, type OceanGrid } from "@/lib/ocean/grid"
import type { Box, Encoding } from "@/lib/ocean/types"

/** At most this many cells are counted, over all the frames */
const SAMPLE_CELLS = 300_000
/** The share of the values left out at each end, so a few odd cells do not set the colours */
const TAIL = 0.02

/**
 * The colour range for the water in `view` over the whole forecast: the
 * 2nd to 98th percentile of every frame given, so the colours hold still
 * while the hours play. Frames are the quantized bytes as fetched: they are
 * counted in a histogram of the 255 values a byte can hold, never decoded.
 * Null when there is too little water in view to go by.
 */
export function playRange(
  frames: Uint8Array[],
  encoding: Encoding,
  grid: OceanGrid,
  view: Box
): [number, number] | null {
  const { r0, r1, c0, c1 } = cellsInBox(grid, view)
  if (r1 < r0 || c1 < c0) return null
  const stride = Math.max(
    1,
    Math.ceil(
      Math.sqrt(
        ((r1 - r0 + 1) * (c1 - c0 + 1) * Math.max(1, frames.length)) /
          SAMPLE_CELLS
      )
    )
  )
  const counts = new Float64Array(256)
  let total = 0
  for (const frame of frames) {
    if (frame.length !== grid.rows * grid.cols) continue
    for (let r = r0; r <= r1; r += stride)
      for (
        let c = c0, i = r * grid.cols + c0;
        c <= c1;
        c += stride, i += stride
      ) {
        const q = frame[i]
        if (q === NO_DATA) continue
        counts[q]++
        total++
      }
  }
  if (total < 10 * frames.length || total < 10) return null

  const at = (share: number) => {
    const wanted = share * total
    let seen = 0
    for (let q = 0; q < NO_DATA; q++) {
      seen += counts[q]
      if (seen > wanted) return q
    }
    return NO_DATA - 1
  }
  const table = decodeTable(encoding)
  const lo = table[at(TAIL)]
  const hi = table[at(1 - TAIL)]
  return hi > lo ? [lo, hi] : null
}
