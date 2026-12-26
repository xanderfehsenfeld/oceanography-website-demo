/**
 * LiveOcean's forecast drifters (LO/post/drifters2, drifters_wgh): floats
 * released on the forecast's first hour and carried by its surface currents
 * for three days, one position an hour. LiveOcean does not publish the
 * currents themselves, so the drifters' own motion is the forecast's surface
 * current where they are.
 */

import { DRIFTER_FILES, type DrifterSetId } from "./movies"

const HOUR_MS = 3_600_000
const EARTH_RADIUS = 6_371_000
const RAD = Math.PI / 180

/** As written by LiveOcean: positions as strings, one per hour */
export interface TrackJson {
  x: string[]
  y: string[]
}

export interface DrifterSet {
  /** UTC ms of each hour */
  times: number[]
  /** per drifter, lon and lat per hour (NaN once it has stranded or left) */
  lon: Float32Array[]
  lat: Float32Array[]
}

/**
 * "12/21/2026 - 04PM PST" (Pacific time, as LiveOcean labels its drifter
 * hours) as UTC ms, or null.
 */
export function parseDrifterTime(label: string): number | null {
  const m = label.match(
    /^(\d{1,2})\/(\d{1,2})\/(\d{4})\s*-\s*(\d{1,2})\s*([AP])M\s+P([SD])T$/i
  )
  if (!m) return null
  const [, month, day, year, hour, ampm, sd] = m
  let h = Number(hour) % 12
  if (ampm.toUpperCase() === "P") h += 12
  const offset = sd.toUpperCase() === "S" ? 8 : 7
  return Date.UTC(Number(year), Number(month) - 1, Number(day), h + offset)
}

export function buildDrifters(
  tracks: TrackJson[],
  labels: string[]
): DrifterSet {
  const times = labels.map(parseDrifterTime)
  if (times.some((t) => t === null)) throw new Error("unreadable drifter times")
  const toArray = (values: string[]) =>
    Float32Array.from(values, (v) => {
      const x = Number(v)
      return Number.isFinite(x) ? x : NaN
    })
  return {
    times: times as number[],
    lon: tracks.map((t) => toArray(t.x)),
    lat: tracks.map((t) => toArray(t.y)),
  }
}

/** LiveOcean's newest drifters, by way of the site's own proxy */
export async function loadDrifters(id: DrifterSetId): Promise<DrifterSet> {
  const get = async (file: string) => {
    const res = await fetch(`/api/liveocean-web/${file}`)
    if (!res.ok) throw new Error(`${res.status} for ${file}`)
    return res.json()
  }
  const { tracks, times } = DRIFTER_FILES[id]
  const [t, h] = await Promise.all([
    get(tracks) as Promise<TrackJson[]>,
    get(times) as Promise<{ t: string[] }[]>,
  ])
  return buildDrifters(t, h[0].t)
}

/** Metres between two points (equirectangular: fine for an hour's drift). */
export function metresBetween(
  lon0: number,
  lat0: number,
  lon1: number,
  lat1: number
): number {
  const x = (lon1 - lon0) * RAD * Math.cos(((lat0 + lat1) / 2) * RAD)
  const y = (lat1 - lat0) * RAD
  return Math.hypot(x, y) * EARTH_RADIUS
}

export interface DrifterAt {
  index: number
  lon: number
  lat: number
  /** m/s over the hour around this time */
  speed: number
  /** east and north components of the velocity, m/s */
  u: number
  v: number
}

/**
 * Every drifter at a time (UTC ms), between its hourly positions, with its
 * velocity over that hour. Empty outside the drifters' three days.
 */
export function driftersAt(set: DrifterSet, time: number): DrifterAt[] {
  const { times } = set
  const n = times.length
  if (n < 2 || time < times[0] || time > times[n - 1]) return []
  const f = (time - times[0]) / HOUR_MS
  const i = Math.min(n - 2, Math.floor(f))
  const w = f - i
  const out: DrifterAt[] = []
  for (let k = 0; k < set.lon.length; k++) {
    const x0 = set.lon[k][i]
    const y0 = set.lat[k][i]
    const x1 = set.lon[k][i + 1]
    const y1 = set.lat[k][i + 1]
    if (!(x0 === x0 && y0 === y0 && x1 === x1 && y1 === y1)) continue
    const dx = (x1 - x0) * RAD * Math.cos(((y0 + y1) / 2) * RAD) * EARTH_RADIUS
    const dy = (y1 - y0) * RAD * EARTH_RADIUS
    const dt = (times[i + 1] - times[i]) / 1000
    const u = dx / dt
    const v = dy / dt
    out.push({
      index: k,
      lon: x0 + (x1 - x0) * w,
      lat: y0 + (y1 - y0) * w,
      speed: Math.hypot(u, v),
      u,
      v,
    })
  }
  return out
}

/** A drifter's path over the hours before `time`, oldest first, ending where it is. */
export function trailOf(
  set: DrifterSet,
  index: number,
  time: number,
  hours: number
): [number, number][] {
  const f = (time - set.times[0]) / HOUR_MS
  const i = Math.floor(f)
  const path: [number, number][] = []
  for (
    let h = Math.max(0, i - hours + 1);
    h <= i && h < set.times.length;
    h++
  ) {
    const x = set.lon[index][h]
    const y = set.lat[index][h]
    if (x === x && y === y) path.push([x, y])
  }
  const now = driftersAtOne(set, index, time)
  if (now) path.push(now)
  return path
}

function driftersAtOne(
  set: DrifterSet,
  k: number,
  time: number
): [number, number] | null {
  const n = set.times.length
  const f = (time - set.times[0]) / HOUR_MS
  if (f < 0 || f > n - 1) return null
  const i = Math.min(n - 2, Math.floor(f))
  const w = f - i
  const x0 = set.lon[k][i]
  const y0 = set.lat[k][i]
  const x1 = set.lon[k][i + 1]
  const y1 = set.lat[k][i + 1]
  if (!(x0 === x0 && y0 === y0 && x1 === x1 && y1 === y1)) return null
  return [x0 + (x1 - x0) * w, y0 + (y1 - y0) * w]
}
