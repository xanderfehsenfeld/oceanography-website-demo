import { gunzipIfNeeded } from "./bytes"
import type { FrameMonth } from "./types"

/**
 * The surface explorer's playback frames: daily fields at half resolution,
 * a month of them in one file of ~0.5-1.2 MB (backend/oceanpipe/
 * surface_frames.py). These are the steps that read a file and turn a day
 * into a field on the site's own grid, so the map draws it exactly as it
 * draws a full-resolution day; surface-frames-loader.ts keeps what has
 * been read.
 */

/** The month a day of the record falls in. */
export function monthOfDay(
  months: FrameMonth[],
  day: number
): FrameMonth | null {
  let lo = 0
  let hi = months.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const m = months[mid]
    if (day < m.day) hi = mid - 1
    else if (day >= m.day + m.days) lo = mid + 1
    else return m
  }
  return null
}

/**
 * Undo a month file's day-to-day delta coding in place: the first frame of
 * `cells` bytes is as stored, every later one is its change from the frame
 * before, mod 256.
 */
export function undeltaFrames(bytes: Uint8Array, cells: number): Uint8Array {
  for (let i = cells; i < bytes.length; i++) {
    bytes[i] = (bytes[i] + bytes[i - cells]) & 0xff
  }
  return bytes
}

/** Fetch a month file and decode it to plain bytes, day-major. */
export async function loadFrameMonth(
  url: string,
  cells: number,
  delta: boolean
): Promise<Uint8Array> {
  const res = await fetch(url, { cache: "force-cache" })
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`)
  const bytes = await gunzipIfNeeded(new Uint8Array(await res.arrayBuffer()))
  return delta ? undeltaFrames(bytes, cells) : bytes
}

/**
 * A coarse frame of bytes as a field on the full grid (NaN = no data).
 *
 * Each coarse cell is the mean of a 2 x 2 block of full cells, so its
 * centre is the corner those four share. A full cell's centre is a quarter
 * of a coarse cell from its own block's centre: it takes 3/4 of its block
 * and 1/4 of the neighbour on its side, along each axis. Neighbours without
 * data are left out; a cell whose own block has none has none.
 */
export function expandFrame(
  coarse: Uint8Array,
  [coarseRows, coarseCols]: [number, number],
  [rows, cols]: [number, number],
  table: Float32Array,
  out: Float32Array = new Float32Array(rows * cols)
): Float32Array {
  // This runs for every day played (about 3 ms for the site's grid), so
  // the loop is written for speed: one coarse cell fills its two cells of
  // a row at a time, and land (more than half the grid) is skipped early.
  for (let r = 0; r < rows; r++) {
    const a = r >> 1
    const b = r & 1 ? Math.min(a + 1, coarseRows - 1) : Math.max(a - 1, 0)
    const rowA = a * coarseCols
    const rowB = b * coarseCols
    const dst = r * cols
    for (let j = 0; j < coarseCols; j++) {
      const c = dst + 2 * j
      const paired = 2 * j + 1 < cols
      const own = table[coarse[rowA + j]]
      if (own !== own) {
        out[c] = NaN
        if (paired) out[c + 1] = NaN
        continue
      }
      const above = table[coarse[rowB + j]]
      const left = j > 0 ? j - 1 : 0
      const right = j + 1 < coarseCols ? j + 1 : j
      out[c] = mix(
        own,
        table[coarse[rowA + left]],
        above,
        table[coarse[rowB + left]]
      )
      if (paired) {
        out[c + 1] = mix(
          own,
          table[coarse[rowA + right]],
          above,
          table[coarse[rowB + right]]
        )
      }
    }
  }
  return out
}

/** 9 : 3 : 3 : 1 of the values that are data (`own` always is). */
function mix(own: number, side: number, above: number, corner: number) {
  const v = (9 * own + 3 * side + 3 * above + corner) / 16
  if (v === v) return v
  let sum = 9 * own
  let weight = 9
  if (side === side) {
    sum += 3 * side
    weight += 3
  }
  if (above === above) {
    sum += 3 * above
    weight += 3
  }
  if (corner === corner) {
    sum += corner
    weight += 1
  }
  return sum / weight
}
