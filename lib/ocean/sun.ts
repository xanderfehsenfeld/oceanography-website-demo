/**
 * Sunrise and sunset, to shade the nights on a forecast's time strip. The
 * NOAA approximation (solar declination and equation of time from the day of
 * the year): within a few minutes at these latitudes, plenty for shading.
 */

const RAD = Math.PI / 180
const DAY_MS = 864e5

/** [sunrise, sunset] in UTC ms for the UTC calendar day holding `dayUtc`. */
export function sunTimes(
  dayUtc: number,
  lat: number,
  lon: number
): [number, number] | null {
  const d = new Date(dayUtc)
  const midnight = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())
  const dayOfYear =
    (midnight - Date.UTC(d.getUTCFullYear(), 0, 1)) / DAY_MS + 1
  const g = ((2 * Math.PI) / 365) * (dayOfYear - 1)
  const eqTime =
    229.18 *
    (0.000075 +
      0.001868 * Math.cos(g) -
      0.032077 * Math.sin(g) -
      0.014615 * Math.cos(2 * g) -
      0.040849 * Math.sin(2 * g))
  const decl =
    0.006918 -
    0.399912 * Math.cos(g) +
    0.070257 * Math.sin(g) -
    0.006758 * Math.cos(2 * g) +
    0.000907 * Math.sin(2 * g) -
    0.002697 * Math.cos(3 * g) +
    0.00148 * Math.sin(3 * g)
  // the sun's centre 0.833° below the horizon: refraction and its radius
  const cosH =
    Math.cos(90.833 * RAD) / (Math.cos(lat * RAD) * Math.cos(decl)) -
    Math.tan(lat * RAD) * Math.tan(decl)
  if (cosH < -1 || cosH > 1) return null // midnight sun or polar night
  const h = Math.acos(cosH) / RAD // degrees
  const noon = 720 - 4 * lon - eqTime // minutes after UTC midnight
  return [
    midnight + (noon - 4 * h) * 60_000,
    midnight + (noon + 4 * h) * 60_000,
  ]
}

/** The nights overlapping [from, to], as [sunset, sunrise] spans. */
export function nights(
  from: number,
  to: number,
  lat: number,
  lon: number
): [number, number][] {
  const out: [number, number][] = []
  for (let t = from - DAY_MS; t <= to + DAY_MS; t += DAY_MS) {
    const today = sunTimes(t, lat, lon)
    const tomorrow = sunTimes(t + DAY_MS, lat, lon)
    if (!today || !tomorrow) continue
    const [a, b] = [today[1], tomorrow[0]]
    if (b > from && a < to) out.push([Math.max(a, from), Math.min(b, to)])
  }
  return out
}
