"use client"

import useSWR from "swr"

import { idle } from "@/lib/idle"
import { gunzipIfNeeded } from "@/lib/ocean/bytes"
import { decodeBytes } from "@/lib/ocean/encoding"
import {
  fetchPointSeries,
  fetchSurfaceManifest,
  OCEAN_DATA_BASE,
} from "@/lib/ocean/fetchers"
import { fetchForecastGrid, type ForecastManifest } from "@/lib/ocean/forecast"
import { locateCell, type OceanGrid } from "@/lib/ocean/grid"
import {
  blockFootprint,
  calendarDay,
  fetchOutlookBlocks,
  fetchOutlookManifest,
  footprintMean,
  footprintSeries,
  rankAgainst,
  shareBelow,
  viewFootprint,
  windowSample,
  type Footprint,
  type Ranked,
} from "@/lib/ocean/outlook"
import type { Box } from "@/lib/ocean/types"

/** What the outlook describes: the water on screen, or a pin's block */
export type OutlookTarget =
  | { kind: "view"; box: Box }
  | { kind: "pin"; id: number; slot: number; lat: number; lng: number }

/** Ranked against the 2013-2024 record */
export interface RankedItem {
  kind: "ranked"
  variable: string
  values: number[]
  days: (Ranked | null)[]
}

/** Not ranked, and why */
export interface UnrankedItem {
  kind: "unranked"
  variable: string
  values: number[]
  /** the models differ; no record of it; or not comparable here */
  reason: "model" | "no-record" | "here"
  /** for "here": the region where the models differ, and which way */
  region?: { label: string; runs: "higher" | "lower" }
}

/** Judged by a threshold: the share of the water past it */
export interface ThresholdItem {
  kind: "threshold"
  variable: string
  level: string
  threshold: number
  values: number[]
  /** share (0-1) of the water below the threshold, by area */
  shares: number[]
}

export type OutlookItem = RankedItem | UnrankedItem | ThresholdItem

export interface Outlook {
  /** each forecast day's start, ms */
  dayStarts: number[]
  items: OutlookItem[]
  /** the record's model and years */
  baseline: { model: string; from: number; to: number; window: number }
}

/** In the order the blurbs are shown */
const RECORDED = ["temp", "salt", "phytoplankton", "oxygen", "NO3"]
const THRESHOLDS: { variable: string; level: string; threshold: number }[] = [
  { variable: "ARAG", level: "surface", threshold: 1 },
  { variable: "oxygen", level: "bottom", threshold: 62.5 },
]
const UNRECORDED = ["PH"]
const DAY_MS = 86_400_000

const dailyCache = new Map<string, Promise<Float32Array>>()

/** One forecast day's mean field (backend/oceanpipe/forecast.py, DAILY). */
function fetchDaily(
  manifest: ForecastManifest,
  variable: string,
  level: string,
  day: number
) {
  const daily = manifest.daily!
  const url = `${OCEAN_DATA_BASE}/forecast/${manifest.date}/${daily.path
    .replace("{region}", daily.region)
    .replace("{var}", variable)
    .replace("{level}", level)
    .replace("{day}", String(day))}`
  let p = dailyCache.get(url)
  if (!p) {
    p = (async () => {
      const res = await fetch(url)
      if (!res.ok) throw new Error(`${res.status} for ${url}`)
      const bytes = await gunzipIfNeeded(
        new Uint8Array(await res.arrayBuffer())
      )
      return decodeBytes(bytes, manifest.variables[variable].encoding)
    })()
    p.catch(() => dailyCache.delete(url))
    dailyCache.set(url, p)
  }
  return p
}

const daysOf = (manifest: ForecastManifest, variable: string, level: string) =>
  manifest.daily?.series[variable]?.[level] ?? []

/** The record of a variable over a footprint, and how it is spaced */
async function recordFor(
  variable: string,
  target: OutlookTarget,
  footprint: Footprint,
  grid: OceanGrid
): Promise<{ series: ArrayLike<number>; start: number; every: number }> {
  if (target.kind === "view") {
    const m = await fetchOutlookManifest()
    const blocks = await fetchOutlookBlocks(variable)
    return {
      series: footprintSeries(blocks, m.dayCount, footprint),
      start: Date.parse(`${m.start}T00:00:00Z`),
      every: m.every,
    }
  }
  const surface = await fetchSurfaceManifest()
  const cell = locateCell(grid, target.lat, target.lng)!
  return {
    series: await fetchPointSeries(variable, cell.row, cell.col),
    start: Date.parse(`${surface.start}T00:00:00Z`),
    every: 1,
  }
}

async function buildOutlook(
  manifest: ForecastManifest,
  target: OutlookTarget
): Promise<Outlook | null> {
  if (!manifest.daily) return null
  await idle()
  const [grid, m, surface] = await Promise.all([
    fetchForecastGrid(manifest, "full"),
    fetchOutlookManifest(),
    fetchSurfaceManifest(),
  ])
  const start = Date.parse(manifest.start)
  const dayStarts = daysOf(manifest, "temp", "surface").map(
    (d) => start + d * DAY_MS
  )
  const water = await fetchDaily(manifest, "temp", "surface", 0)

  let footprint: Footprint
  let coarseBlock: number | null = null
  if (target.kind === "view") {
    footprint = viewFootprint(grid, water, target.box, m.block)
  } else {
    const cell = locateCell(grid, target.lat, target.lng)
    if (!cell) return null
    footprint = blockFootprint(
      grid,
      water,
      cell.row,
      cell.col,
      surface.series!.blockSize
    )
    coarseBlock =
      Math.floor(cell.row / m.block) * Math.ceil(grid.cols / m.block) +
      Math.floor(cell.col / m.block)
  }
  if (footprint.cells.length === 0) return null

  // Is a variable comparable over this water? (the pipeline's check)
  const comparableHere = (variable: string) => {
    const rule = m.comparable[variable]
    if (rule === undefined || rule === false) return false
    if (rule === true) return true
    const excluded = new Set(m.excluded?.[variable] ?? [])
    if (coarseBlock !== null) return !excluded.has(coarseBlock)
    let inside = 0
    let total = 0
    for (const [b, w] of footprint.blocks) {
      total += w
      // view footprints are in the same blocks as the exclusions
      if (excluded.has(b)) inside += w
    }
    return inside <= total / 2
  }

  const fields = (variable: string, level: string) =>
    Promise.all(
      daysOf(manifest, variable, level).map((d) =>
        fetchDaily(manifest, variable, level, d)
      )
    )

  const recorded = RECORDED.map(
    async (variable): Promise<OutlookItem | null> => {
      const frames = await fields(variable, "surface")
      // One variable at a time, when the browser is idle: the map stays smooth
      await idle()
      if (!frames.length) return null
      const values = frames.map((f) => footprintMean(grid, f, footprint))
      if (m.comparable[variable] === false)
        return { kind: "unranked", variable, values, reason: "model" }
      if (!comparableHere(variable)) {
        const rule = m.comparable[variable] as {
          label: string
          runs: "higher" | "lower"
        }
        return {
          kind: "unranked",
          variable,
          values,
          reason: "here",
          region: { label: rule.label, runs: rule.runs },
        }
      }
      const record = await recordFor(variable, target, footprint, grid)
      const days = values.map((v, d) =>
        rankAgainst(
          windowSample(
            record.series,
            record.start,
            record.every,
            calendarDay(dayStarts[d] + DAY_MS / 2),
            m.window
          ),
          v
        )
      )
      return { kind: "ranked", variable, values, days }
    }
  )
  const thresholds = THRESHOLDS.map(
    async ({ variable, level, threshold }): Promise<OutlookItem | null> => {
      const frames = await fields(variable, level)
      await idle()
      if (!frames.length) return null
      return {
        kind: "threshold",
        variable,
        level,
        threshold,
        values: frames.map((f) => footprintMean(grid, f, footprint)),
        shares: frames.map((f) =>
          shareBelow(grid, f, footprint.cells, threshold)
        ),
      }
    }
  )
  const unrecorded = UNRECORDED.map(
    async (variable): Promise<OutlookItem | null> => {
      const frames = await fields(variable, "surface")
      await idle()
      if (!frames.length) return null
      return {
        kind: "unranked",
        variable,
        values: frames.map((f) => footprintMean(grid, f, footprint)),
        reason: "no-record",
      }
    }
  )
  const items = (
    await Promise.all([...recorded, ...unrecorded, ...thresholds])
  ).filter((x): x is OutlookItem => x !== null)
  const from = new Date(m.start).getUTCFullYear()
  const to = new Date(
    Date.parse(m.start) + (m.dayCount - 1) * m.every * DAY_MS
  ).getUTCFullYear()
  return {
    dayStarts,
    items,
    baseline: { model: m.model, from, to, window: m.window },
  }
}

const targetKey = (t: OutlookTarget) =>
  t.kind === "view"
    ? `view/${[t.box.west, t.box.south, t.box.east, t.box.north].map((x) => x.toFixed(3)).join(",")}`
    : `pin/${t.lat.toFixed(4)},${t.lng.toFixed(4)}`

/** The outlook for a target, recomputed when it or the forecast changes. */
export function useOutlook(
  manifest: ForecastManifest | undefined,
  target: OutlookTarget | null
) {
  return useSWR(
    manifest && target
      ? ["forecast-outlook", manifest.date, targetKey(target)]
      : null,
    () => buildOutlook(manifest!, target!),
    { keepPreviousData: true, revalidateOnFocus: false }
  )
}
