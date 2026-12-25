/**
 * The next days in a few sentences, from the numbers on the page.
 *
 * Made the way SumTime-Mousam wrote marine forecasts (Reiter, Sripada et
 * al. 2005, "Choosing words in computer-generated weather forecasts"): find
 * the turning points of the series, keep the few that matter, then word each
 * with a fixed vocabulary, where one phrase always means the same hours. No
 * language model: every number is one the page computed.
 */
import {
  CHECK_WORDS,
  errorPhrase,
  type CheckField,
  type CheckResult,
} from "@/lib/ocean/model-check"
import { compassFrom, KNOTS } from "@/lib/ocean/wind"
import { shownUnit, signedLevel, type UnitSystem } from "@/lib/units"

import type { Outlook } from "./useOutlook"
import { formatValue, variableById } from "./variables"

const HOUR_MS = 3_600_000
const PACIFIC = "America/Los_Angeles"
const weekday = new Intl.DateTimeFormat("en-US", {
  timeZone: PACIFIC,
  weekday: "long",
})
const clockHour = new Intl.DateTimeFormat("en-US", {
  timeZone: PACIFIC,
  hour: "numeric",
  hourCycle: "h23",
})
const shortDay = new Intl.DateTimeFormat("en-US", {
  timeZone: PACIFIC,
  weekday: "short",
})
const hourOfDay = new Intl.DateTimeFormat("en-US", {
  timeZone: PACIFIC,
  hour: "numeric",
})
/** "Tue, 5 PM". Browsers disagree on the comma when asked for both at once */
const clock = {
  format: (time: number) =>
    `${shortDay.format(time)}, ${hourOfDay.format(time)}`,
}

/** "early Wednesday" (0-6), "Wednesday morning" (6-12), "… afternoon", "… evening" (18-24) */
export function partOfDay(time: number): string {
  const day = weekday.format(time)
  const hour = Number(clockHour.format(time))
  if (hour < 6) return `early ${day}`
  return `${day} ${hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening"}`
}

// --------------------------------------------------------------------- wind

type Vector = [u: number, v: number]

/** Three-hour means, so that one gusty hour is not a turning point */
const smooth = (points: Vector[]): Vector[] =>
  points.map((_, i) => {
    const near = points.slice(Math.max(0, i - 1), i + 2)
    return [0, 1].map(
      (k) => near.reduce((sum, p) => sum + p[k], 0) / near.length
    ) as Vector
  })

/**
 * The turning points of a series: the fewest whose straight lines stay
 * within `tolerance` of every point. On the wind as a vector, so that a
 * change of direction counts as a change of strength does.
 */
export function turningPoints(points: Vector[], tolerance: number): number[] {
  const between = (a: number, b: number): number[] => {
    let worst = -1
    let far = tolerance
    for (let i = a + 1; i < b; i++) {
      const w = (i - a) / (b - a)
      const d = Math.hypot(
        ...[0, 1].map(
          (k) =>
            points[i][k] - (points[a][k] + (points[b][k] - points[a][k]) * w)
        )
      )
      if (d > far) [worst, far] = [i, d]
    }
    return worst < 0 ? [] : [...between(a, worst), worst, ...between(worst, b)]
  }
  return points.length < 2
    ? points.map((_, i) => i)
    : [0, ...between(0, points.length - 1), points.length - 1]
}

const LIGHT = 5
/** A change of speed smaller than this (knots) is "steady" */
const STEADY = 4
/** A change of direction smaller than this (degrees) goes unsaid */
const SAME_WAY = 40
/** At most this many changes: a forecast is read, not studied */
const MAX_CHANGES = 3

const knotsOf = ([u, v]: Vector) => Math.hypot(u, v)
const roughly = (knots: number) => Math.round(knots)
const turned = (a: Vector, b: Vector) => {
  const d = Math.abs(Math.atan2(a[0], a[1]) - Math.atan2(b[0], b[1]))
  return (Math.min(d, 2 * Math.PI - d) * 180) / Math.PI
}

export interface WindSeries {
  /** UTC ms of the first value; then one an hour */
  start: number
  /** towards the east and north, m/s; null where unknown */
  u: (number | null)[]
  v: (number | null)[]
}

/** "Wind at X: SSW 15 knots now, easing to 6 by Wednesday morning, then …" */
export function windSentence(
  place: string,
  wind: WindSeries,
  from: number
): string | null {
  const first = Math.max(0, Math.ceil((from - wind.start) / HOUR_MS))
  const raw: Vector[] = []
  for (let i = first; i < wind.u.length; i++) {
    const u = wind.u[i]
    const v = wind.v[i]
    if (u === null || v === null) break
    raw.push([u * KNOTS, v * KNOTS])
  }
  if (raw.length < 6) return null
  const points = smooth(raw)
  let tolerance = 4
  let turns = turningPoints(points, tolerance)
  while (turns.length > MAX_CHANGES + 1)
    turns = turningPoints(points, (tolerance += 1))

  const direction = (p: Vector) => compassFrom(p[0], p[1])
  const timeOf = (i: number) => wind.start + (first + i) * HOUR_MS
  const opening = points[0]
  const light = knotsOf(opening) < LIGHT
  let text = light
    ? "light now"
    : `${roughly(knotsOf(opening))} knots from the ${direction(opening)} now`

  let said = opening
  const changes: string[] = []
  for (const i of turns.slice(1)) {
    const p = points[i]
    const knots = knotsOf(p)
    const change = knots - knotsOf(said)
    const isLight = knots < LIGHT
    const wasLight = knotsOf(said) < LIGHT
    const newWay = !isLight && (wasLight || turned(said, p) >= SAME_WAY)
    if (isLight && wasLight) continue
    if (Math.abs(change) < STEADY && !newWay) continue
    const by = `by ${partOfDay(timeOf(i))}`
    changes.push(
      isLight
        ? `dying down ${by}`
        : Math.abs(change) < STEADY
          ? `turning ${direction(p)} ${by}`
          : `${change > 0 ? "building" : "easing"} to ${roughly(knots)}${
              newWay ? ` from the ${direction(p)}` : ""
            } ${by}`
    )
    said = p
  }
  text += changes.length
    ? `, ${changes.join(", then ")}`
    : " and little changed"
  // The moorings are called "off Grays Harbor" and "Seattle"
  const where = /^(off|in|near) /.test(place) ? place : `at ${place}`
  return `Wind ${where}: ${text}.`
}

// --------------------------------------------------------------------- tide

/** The highest and the lowest water still to come */
export function tideSentence(
  zeta: ArrayLike<number>,
  start: number,
  from: number,
  system: UnitSystem
): string | null {
  let high = -1
  let low = -1
  // Turns only: the ends of the series are not high or low water
  for (let i = 1; i < zeta.length - 1; i++) {
    if (start + i * HOUR_MS < from) continue
    const [before, z, after] = [zeta[i - 1], zeta[i], zeta[i + 1]]
    if (before < z && z >= after && (high < 0 || z > zeta[high])) high = i
    if (before > z && z <= after && (low < 0 || z < zeta[low])) low = i
  }
  if (high < 0 || low < 0) return null
  const say = (i: number) =>
    `${signedLevel(zeta[i], system)} around ${clock.format(start + i * HOUR_MS)}`
  return `Highest tide ${say(high)}, lowest ${say(low)} (from mean sea level).`
}

// -------------------------------------------------------------------- water

/** The variable that changes most for the time of year, if any does much */
export function changeOfNote(
  outlook: Outlook,
  focus: number,
  dayName: (day: number) => string,
  system: UnitSystem
): string | null {
  let best: { text: string; size: number } | null = null
  for (const item of outlook.items) {
    if (item.kind !== "ranked") continue
    const last = item.values.length - 1
    const now = item.days[focus]
    const from = item.values[focus]
    const to = item.values[last]
    if (!now || last <= focus || !(from === from) || !(to === to)) continue
    const spread = now.usual[3] - now.usual[1]
    const size = spread > 0 ? Math.abs(to - from) / spread : 0
    if (size < 0.5 || (best && size <= best.size)) continue
    const v = variableById(item.variable)
    best = {
      size,
      text: `${v.label} ${to > from ? "rises" : "falls"} from ${shownUnit(v.units, system).number(from, v.digits)} to ${formatValue(v, to, system)} by ${dayName(last)}.`,
    }
  }
  return best?.text ?? null
}

// -------------------------------------------------------------------- trust

/** Which of the surface variables the model is known to get wrong here */
export function trustSentence(
  results: [CheckField, CheckResult | null][],
  system: UnitSystem
): string | null {
  const poor = results.filter(([, r]) => r?.verdict === "poor")
  if (!poor.length) return null
  return `Past measurements say to be wary of the model's ${poor
    .map(
      ([field, r]) =>
        `surface ${CHECK_WORDS[field].name} here (${errorPhrase(field, r!, system)})`
    )
    .join(" and ")}.`
}
