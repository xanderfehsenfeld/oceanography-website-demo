import type {
  ForecastManifest,
  ForecastMoorings,
  Mooring,
  MooringWind,
} from "@/lib/ocean/forecast"
import type { Box } from "@/lib/ocean/types"

const HOUR_MS = 3_600_000

/**
 * A movie's hours: the latest forecast, and for a movie that starts before
 * it (the Washington shelf movie shows five days) the first day of each
 * earlier forecast, as LiveOcean does: the past of a forecast is the start
 * of the ones before it.
 */
export interface Timeline {
  /** UTC ms of hour 0 */
  start: number
  /** the last hour (hours run 0..last, one apart) */
  last: number
  /** the forecasts used, oldest first, each with its first hour on the timeline */
  parts: { manifest: ForecastManifest; from: number; to: number }[]
}

/** One frame of a forecast, placed on the timeline */
export interface FrameRef {
  manifest: ForecastManifest
  step: number
  /** hours from the timeline's start */
  hour: number
}

const startOf = (m: ForecastManifest) => Date.parse(m.start)

/**
 * Join earlier forecasts (any order; missing ones as null) before the
 * latest. Each covers the hours until the next one starts; a gap stops the
 * timeline going further back.
 */
export function buildTimeline(
  latest: ForecastManifest,
  earlier: (ForecastManifest | null)[],
  lastHour: number
): Timeline {
  const before = earlier
    .filter((m): m is ForecastManifest => !!m)
    .sort((a, b) => startOf(a) - startOf(b))
  // Back from the latest, as long as each reaches the next
  const chain: ForecastManifest[] = [latest]
  for (let i = before.length - 1; i >= 0; i--) {
    const next = chain[0]
    const gap = (startOf(next) - startOf(before[i])) / HOUR_MS
    // A forecast runs three days: one that ends before the next starts leaves a gap
    if (gap > 0 && gap <= 72) chain.unshift(before[i])
    else break
  }
  const start = startOf(chain[0])
  const parts = chain.map((manifest, i) => {
    const from = (startOf(manifest) - start) / HOUR_MS
    const to =
      i + 1 < chain.length
        ? (startOf(chain[i + 1]) - start) / HOUR_MS
        : from + lastHour + 1
    return { manifest, from, to }
  })
  return { start, last: parts[parts.length - 1].to - 1, parts }
}

/** Every frame of a series on the timeline, in time order. */
export function framesOf(
  timeline: Timeline,
  region: string,
  variable: string,
  level: string
): FrameRef[] {
  const out: FrameRef[] = []
  for (const { manifest, from, to } of timeline.parts) {
    const hours = manifest.regions[region]?.series[variable]?.[level]?.hours
    if (!hours) continue
    hours.forEach((h, step) => {
      const hour = from + h
      if (hour < to) out.push({ manifest, step, hour })
    })
  }
  return out
}

/**
 * Hourly series at a mooring along the timeline: sea level (m) and wind,
 * from each forecast's own moorings file (NaN and null where one is missing).
 */
export function mooringSeries(
  timeline: Timeline,
  moorings: (ForecastMoorings | null)[],
  id: string
): { zeta: number[]; wind: MooringWind | null } {
  const n = timeline.last + 1
  const zeta = new Array<number>(n).fill(NaN)
  const u = new Array<number | null>(n).fill(null)
  const v = new Array<number | null>(n).fill(null)
  const source = new Array<"forecast" | "observed" | null>(n).fill(null)
  let wind: MooringWind | null = null
  timeline.parts.forEach(({ manifest, from, to }) => {
    const file = moorings.find((m) => m?.date === manifest.date)
    const at = file?.moorings[id]
    if (!at) return
    for (let h = from; h < to && h < n; h++) {
      const k = h - from
      if (k < at.zeta.length) zeta[h] = at.zeta[k]
      if (at.wind && k < at.wind.u.length) {
        u[h] = at.wind.u[k]
        v[h] = at.wind.v[k]
        source[h] = at.wind.source[k]
      }
    }
    // The latest forecast's notes about where its wind is from
    if (at.wind) wind = { ...at.wind, u, v, source }
  })
  return { zeta, wind }
}

/** The dates of the `days` forecasts before one ("2026-12-22" → 21st, 20th). */
export function earlierDates(date: string, days: number): string[] {
  const t = Date.parse(`${date}T00:00:00Z`)
  return Array.from({ length: days }, (_, i) =>
    new Date(t - (i + 1) * 24 * HOUR_MS).toISOString().slice(0, 10)
  )
}

/**
 * How many days before the latest forecast something starts, 0 to 3.
 * LiveOcean posts some drifters later in the day than the forecast, so until
 * then they are the day before's.
 */
export function daysBefore(latest: ForecastManifest, time: number): number {
  const days = Math.round((startOf(latest) - time) / (24 * HOUR_MS))
  return Math.min(3, Math.max(0, days))
}

/** The moorings' sea level and wind, hourly from `start` (UTC ms) */
export interface TideAndWind {
  start: number
  moorings: Record<string, Mooring>
}

/** Every mooring's series along the timeline; null without any moorings. */
export function joinMoorings(
  timeline: Timeline,
  files: (ForecastMoorings | null)[]
): TideAndWind | null {
  const moorings: Record<string, Mooring> = {}
  for (const file of files)
    for (const [id, mooring] of Object.entries(file?.moorings ?? {}))
      moorings[id] = { ...mooring, ...mooringSeries(timeline, files, id) }
  return Object.keys(moorings).length
    ? { start: timeline.start, moorings }
    : null
}

/** The one of some moorings nearest a place; the first when there is no place. */
export function nearestMooring(
  moorings: Mooring[],
  at: { lat: number; lng: number } | null
): Mooring | null {
  if (!at) return moorings[0] ?? null
  // A degree of longitude is shorter than one of latitude
  const east = Math.cos((at.lat * Math.PI) / 180)
  const distance = (m: Mooring) =>
    Math.hypot(m.lat - at.lat, (m.lon - at.lng) * east)
  return moorings.reduce<Mooring | null>(
    (best, m) => (best && distance(best) <= distance(m) ? best : m),
    null
  )
}

/**
 * The mooring to show for a view: the one nearest its middle. Those that
 * speak for a small area only (`local`) count once none of the others is in
 * the view. The first until there is a view.
 */
export function mooringInView(
  moorings: Mooring[],
  local: Mooring[],
  view: Box | null
): Mooring | null {
  if (!view) return moorings[0] ?? null
  const inView = moorings.some(
    (m) =>
      m.lat > view.south &&
      m.lat < view.north &&
      m.lon > view.west &&
      m.lon < view.east
  )
  return nearestMooring(inView ? moorings : [...moorings, ...local], {
    lat: (view.south + view.north) / 2,
    lng: (view.west + view.east) / 2,
  })
}
