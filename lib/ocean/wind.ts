import type { MooringWind } from "@/lib/ocean/forecast"

/** m/s to knots */
export const KNOTS = 1.94384
const COMPASS = [
  "N",
  "NNE",
  "NE",
  "ENE",
  "E",
  "ESE",
  "SE",
  "SSE",
  "S",
  "SSW",
  "SW",
  "WSW",
  "W",
  "WNW",
  "NW",
  "NNW",
]

/**
 * The direction wind blows FROM, as sailors and forecasts name it, given
 * the velocity it blows towards (u east, v north).
 */
export function compassFrom(u: number, v: number): string {
  const towards = Math.atan2(u, v) * (180 / Math.PI)
  const from = (towards + 180 + 360) % 360
  return COMPASS[Math.round(from / 22.5) % 16]
}

export interface WindAt {
  u: number
  v: number
  knots: number
  from: string
  source: "forecast" | "observed"
}

/** The wind at a fractional hour, linear between hours; null without wind. */
export function windAt(wind: MooringWind | null, hour: number): WindAt | null {
  if (!wind) return null
  const n = wind.u.length
  if (!(hour >= 0) || hour > n - 1) return null
  const i = Math.min(n - 1, Math.floor(hour))
  const j = Math.min(n - 1, i + 1)
  const w = hour - i
  const u0 = wind.u[i]
  const v0 = wind.v[i]
  if (u0 === null || v0 === null) return null
  const u1 = wind.u[j] ?? u0
  const v1 = wind.v[j] ?? v0
  const u = u0 + (u1 - u0) * w
  const v = v0 + (v1 - v0) * w
  return {
    u,
    v,
    knots: Math.hypot(u, v) * KNOTS,
    from: compassFrom(u, v),
    source: wind.source[w < 0.5 ? i : j] ?? wind.source[i] ?? "forecast",
  }
}

/** "12 knots from the SSW", and whether it was measured */
export const windText = (wind: WindAt) =>
  `${wind.knots.toFixed(0)} knots from the ${wind.from}${wind.source === "observed" ? " (measured)" : ""}`
