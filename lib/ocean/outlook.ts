/**
 * Is the forecast unusual for the time of year, for the water the reader is
 * looking at? (the Ocean Forecast's outlook)
 *
 * The forecast's daily mean over some water (the map's view, or the block a
 * pin is in) is ranked among the 2013-2024 hindcast's daily means over the
 * same water, on every day within WINDOW days of the same calendar date: a
 * day-of-year percentile climatology. backend/oceanpipe/README.md ("The
 * forecast outlook") gives the reasons and the check behind it; the
 * pipeline's outlook.py has the same calendar and rank.
 *
 * Both sides average the same thing: the view's water is a set of blocks,
 * each weighted by its water cells in view, and a block's value is the mean
 * of all its water cells, in the hindcast and in the forecast alike.
 */

import { gunzipIfNeeded } from "./bytes"
import { decodeBytes, deltaDecode } from "./encoding"
import { OCEAN_DATA_BASE } from "./fetchers"
import type { OceanGrid } from "./grid"
import type { Box, Encoding } from "./types"

export const WINDOW = 15
/** Percentile ranks outside these are "unusual" */
export const UNUSUAL: [number, number] = [10, 90]
/** ... and outside these "a little" high or low */
export const TYPICAL: [number, number] = [25, 75]

const DAY_MS = 86_400_000

/** 0..364 in a year without 29 February, which counts as the 28th (UTC). */
export function calendarDay(time: number): number {
  const d = new Date(time)
  const month = d.getUTCMonth()
  const day = month === 1 && d.getUTCDate() === 29 ? 28 : d.getUTCDate()
  return Math.round(
    (Date.UTC(2001, month, day) - Date.UTC(2001, 0, 1)) / DAY_MS
  )
}

/**
 * The values of a daily series (every `every` days from `start`) within
 * `window` days of a calendar day, in any year, sorted.
 */
export function windowSample(
  series: ArrayLike<number>,
  start: number,
  every: number,
  centre: number,
  window = WINDOW
): number[] {
  const out: number[] = []
  for (let i = 0; i < series.length; i++) {
    const v = series[i]
    if (!(v === v)) continue
    const d = Math.abs(calendarDay(start + i * every * DAY_MS) - centre)
    if (Math.min(d, 365 - d) <= window) out.push(v)
  }
  return out.sort((a, b) => a - b)
}

/** Percentile rank, 0-100, ties counted as half. `sorted` ascending. */
export function percentileRank(sorted: number[], value: number): number {
  let below = 0
  let equal = 0
  for (const v of sorted) {
    if (v < value) below++
    else if (v === value) equal++
  }
  return (100 * (below + equal / 2)) / sorted.length
}

/** Linear-interpolated percentile p (0-100) of an ascending array. */
export function quantile(sorted: number[], p: number): number {
  const at = (p / 100) * (sorted.length - 1)
  const i = Math.floor(at)
  const f = at - i
  return i + 1 < sorted.length
    ? sorted[i] * (1 - f) + sorted[i + 1] * f
    : sorted[i]
}

export type OutlookClass =
  | "record-low"
  | "unusually-low"
  | "low"
  | "typical"
  | "high"
  | "unusually-high"
  | "record-high"

export function classify(sorted: number[], value: number): OutlookClass {
  if (value < sorted[0]) return "record-low"
  if (value > sorted[sorted.length - 1]) return "record-high"
  const rank = percentileRank(sorted, value)
  if (rank < UNUSUAL[0]) return "unusually-low"
  if (rank > UNUSUAL[1]) return "unusually-high"
  if (rank < TYPICAL[0]) return "low"
  if (rank > TYPICAL[1]) return "high"
  return "typical"
}

/** What the record says about one day: the forecast's place in it */
export interface Ranked {
  value: number
  rank: number
  class: OutlookClass
  /** 10th, 25th, 50th, 75th and 90th percentiles of the record */
  usual: [number, number, number, number, number]
  /** lowest and highest in the record */
  record: [number, number]
  /** days in the sample */
  n: number
}

export function rankAgainst(sorted: number[], value: number): Ranked | null {
  if (sorted.length < 30 || !(value === value)) return null
  return {
    value,
    rank: percentileRank(sorted, value),
    class: classify(sorted, value),
    usual: [10, 25, 50, 75, 90].map((p) =>
      quantile(sorted, p)
    ) as Ranked["usual"],
    record: [sorted[0], sorted[sorted.length - 1]],
    n: sorted.length,
  }
}

// ------------------------------------------------------------ footprints

/**
 * Water to describe: blocks of `size` cells, each with a weight (its water
 * cells that are in view), and the water cells themselves.
 */
export interface Footprint {
  size: number
  /** block index (row-major over blocks) -> weight */
  blocks: Map<number, number>
  /** cell indices, for shares of the water */
  cells: number[]
}

const blockCols = (grid: OceanGrid, size: number) => Math.ceil(grid.cols / size)

/** The water cells in a box, by the blocks they are in. */
export function viewFootprint(
  grid: OceanGrid,
  water: ArrayLike<number>,
  box: Box,
  size: number
): Footprint {
  const bc = blockCols(grid, size)
  const blocks = new Map<number, number>()
  const cells: number[] = []
  for (let r = 0; r < grid.rows; r++) {
    if (grid.lat[r] < box.south || grid.lat[r] > box.north) continue
    for (let c = 0; c < grid.cols; c++) {
      if (grid.lon[c] < box.west || grid.lon[c] > box.east) continue
      const i = r * grid.cols + c
      if (!(water[i] === water[i])) continue
      cells.push(i)
      const b = Math.floor(r / size) * bc + Math.floor(c / size)
      blocks.set(b, (blocks.get(b) ?? 0) + 1)
    }
  }
  return { size, blocks, cells }
}

/** The block of `size` cells a cell is in, all of it. */
export function blockFootprint(
  grid: OceanGrid,
  water: ArrayLike<number>,
  row: number,
  col: number,
  size: number
): Footprint {
  const br = Math.floor(row / size)
  const bcol = Math.floor(col / size)
  const cells: number[] = []
  for (let r = br * size; r < Math.min(grid.rows, (br + 1) * size); r++)
    for (let c = bcol * size; c < Math.min(grid.cols, (bcol + 1) * size); c++) {
      const i = r * grid.cols + c
      if (water[i] === water[i]) cells.push(i)
    }
  const block = br * blockCols(grid, size) + bcol
  return {
    size,
    blocks: new Map(cells.length ? [[block, cells.length]] : []),
    cells,
  }
}

/**
 * A field's mean over a footprint, the way the hindcast side is averaged:
 * each block's mean over all its water, weighted.
 */
export function footprintMean(
  grid: OceanGrid,
  field: ArrayLike<number>,
  footprint: Footprint
): number {
  const { size } = footprint
  const bc = blockCols(grid, size)
  let total = 0
  let weight = 0
  for (const [b, w] of footprint.blocks) {
    const r0 = Math.floor(b / bc) * size
    const c0 = (b % bc) * size
    let sum = 0
    let n = 0
    for (let r = r0; r < Math.min(grid.rows, r0 + size); r++)
      for (let c = c0; c < Math.min(grid.cols, c0 + size); c++) {
        const v = field[r * grid.cols + c]
        if (v === v) {
          sum += v
          n++
        }
      }
    if (n) {
      total += (sum / n) * w
      weight += w
    }
  }
  return weight ? total / weight : NaN
}

/** A daily series over a footprint from block series (blocks x days). */
export function footprintSeries(
  blocks: Float32Array,
  days: number,
  footprint: Footprint
): Float32Array {
  const out = new Float32Array(days)
  for (let d = 0; d < days; d++) {
    let total = 0
    let weight = 0
    for (const [b, w] of footprint.blocks) {
      const v = blocks[b * days + d]
      if (v === v) {
        total += v * w
        weight += w
      }
    }
    out[d] = weight ? total / weight : NaN
  }
  return out
}

/** Area of each cell, relative (for shares of the water). */
export function cellArea(grid: OceanGrid, i: number): number {
  const r = Math.floor(i / grid.cols)
  const c = i % grid.cols
  return (
    (grid.latEdges[r + 1] - grid.latEdges[r]) *
    (grid.lonEdges[c + 1] - grid.lonEdges[c]) *
    Math.cos((grid.lat[r] * Math.PI) / 180)
  )
}

/** The share of a footprint's water (by area) below a threshold. */
export function shareBelow(
  grid: OceanGrid,
  field: ArrayLike<number>,
  cells: number[],
  threshold: number
): number {
  let below = 0
  let total = 0
  for (const i of cells) {
    const v = field[i]
    if (!(v === v)) continue
    const a = cellArea(grid, i)
    total += a
    if (v < threshold) below += a
  }
  return total ? below / total : NaN
}

// ------------------------------------------------------------ the record

export interface OutlookBlocksManifest {
  model: string
  block: number
  shape: [number, number]
  /** first day, ISO */
  start: string
  every: number
  dayCount: number
  window: number
  path: string
  /** whether each variable can be compared, from the pipeline's check */
  comparable: Record<
    string,
    boolean | { except: string; label: string; runs: "higher" | "lower" }
  >
  /** by variable: blocks (indices) where it can't, e.g. the open ocean */
  excluded?: Record<string, number[]>
  variables: Record<string, { encoding: Encoding }>
}

const memo = new Map<string, Promise<unknown>>()
function once<T>(key: string, load: () => Promise<T>): Promise<T> {
  let p = memo.get(key) as Promise<T> | undefined
  if (!p) {
    p = load()
    p.catch(() => memo.delete(key))
    memo.set(key, p)
  }
  return p
}

async function fetchOk(url: string) {
  const res = await fetch(url, { cache: "force-cache" })
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`)
  return res
}

export const fetchOutlookManifest = () =>
  once(
    "outlook/manifest",
    async () =>
      (
        await fetchOk(`${OCEAN_DATA_BASE}/outlook/manifest.json`)
      ).json() as Promise<OutlookBlocksManifest>
  )

/** The record of one variable over the view's blocks: blocks x days, decoded. */
export const fetchOutlookBlocks = (variable: string) =>
  once(`outlook/blocks/${variable}`, async () => {
    const m = await fetchOutlookManifest()
    const res = await fetchOk(
      `${OCEAN_DATA_BASE}/outlook/${m.path.replace("{var}", variable)}`
    )
    const bytes = deltaDecode(
      await gunzipIfNeeded(new Uint8Array(await res.arrayBuffer())),
      m.dayCount
    )
    return decodeBytes(bytes, m.variables[variable].encoding)
  })
