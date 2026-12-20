import { NO_DATA } from "./encoding"
import type { BloomDefinition, BloomTrend } from "./types"

/**
 * Reading the bloom-timing files (backend/oceanpipe/bloom.py). A frame byte
 * is the day of the year the bloom starts (1 = 1 January), `noBloom` (254)
 * where the water has no start and NO_DATA (255) on land.
 *
 * Nothing here detects a bloom: the dates and thresholds all come from the
 * pipeline, so the map, the chart and the pinned series cannot disagree
 * about the definition.
 */

const DAY_MS = 86_400_000

/** UTC milliseconds of a day of year (1 = 1 January). */
export const dayOfYearTime = (year: number, day: number) =>
  Date.UTC(year, 0, 1) + (day - 1) * DAY_MS

/** "28 March" for a day of year; fractional days round to the nearest. */
export function formatDayOfYear(day: number, year = 2001, short = false) {
  return new Date(dayOfYearTime(year, Math.round(day))).toLocaleDateString(
    "en-GB",
    { day: "numeric", month: short ? "short" : "long", timeZone: "UTC" }
  )
}

/** First day of each month as a day of year, in a year that isn't a leap year. */
export const MONTH_STARTS = [
  1, 32, 60, 91, 121, 152, 182, 213, 244, 274, 305, 335,
]

/**
 * Start days as the field layer wants them: the day for cells with a start,
 * `marker` for water without one, NaN for land.
 */
export function startField(
  bytes: Uint8Array,
  noBloom: number,
  marker: number
): Float32Array {
  const out = new Float32Array(bytes.length)
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]
    out[i] = b === NO_DATA ? NaN : b >= noBloom ? marker : b
  }
  return out
}

/**
 * Days later (+) or earlier (-) than the cell's usual start: this year's
 * day minus the cell's median over the years. `marker` where either is
 * missing, NaN for land.
 */
export function differenceField(
  bytes: Uint8Array,
  median: Uint8Array,
  noBloom: number,
  marker: number
): Float32Array {
  const out = new Float32Array(bytes.length)
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]
    const m = median[i]
    out[i] = b === NO_DATA ? NaN : b >= noBloom || m >= noBloom ? marker : b - m
  }
  return out
}

/** The start day in a byte, or null for "no start" and land. */
export const startDay = (byte: number | undefined, noBloom: number) =>
  byte === undefined || byte >= noBloom ? null : byte

/**
 * Centred running mean that shrinks at the ends, as `smooth` in
 * backend/oceanpipe/bloom.py. Only for drawing the smoothed curve.
 */
export function runningMean(
  values: ArrayLike<number>,
  days: number
): Float32Array {
  const n = values.length
  const half = Math.floor(days / 2)
  const out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    let sum = 0
    let count = 0
    for (let j = Math.max(0, i - half); j <= Math.min(n - 1, i + half); j++) {
      const v = values[j]
      if (v === v) {
        sum += v
        count++
      }
    }
    out[i] = count ? sum / count : NaN
  }
  return out
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
]

/** The definition in plain words, from the numbers the pipeline used. */
export function describeDefinition(d: BloomDefinition): string {
  const date = ([m, day]: [number, number]) => `${day} ${MONTHS[m - 1]}`
  const percent = Math.round(d.aboveMedian * 1000) / 10
  return (
    `the first day between ${date(d.windowStart)} and ${date(d.windowEnd)} on which ` +
    `the ${d.smoothDays}-day average of surface phytoplankton rises more than ${percent}% above ` +
    `that place's median for the year, and then stays above it for at least ${d.persistDays} days in a row`
  )
}

/** The trend line's value in a year, or NaN without a trend. */
export const trendAt = (t: BloomTrend, year: number) =>
  t.slope === null || t.intercept === null || t.meanYear === null
    ? NaN
    : t.intercept + t.slope * (year - t.meanYear)

/**
 * A trend in plain words, per decade, with its 95% interval and whether it
 * can be told from no trend at all.
 */
export function describeTrend(t: BloomTrend): string {
  if (t.slope === null || t.ci95 === null) {
    return `With ${t.n} years there are too few to fit a trend.`
  }
  const perDecade = t.slope * 10
  const size = Math.abs(perDecade)
  const interval = t.ci95 * 10
  const fmt = (v: number) => (v < 10 ? v.toFixed(1) : String(Math.round(v)))
  const direction =
    size < 0.05 ? "no change" : perDecade < 0 ? "earlier" : "later"
  const lead =
    direction === "no change"
      ? "The fitted trend is flat"
      : `The fitted trend is about ${fmt(size)} days ${direction} per decade`
  const verdict = t.distinguishable
    ? `With ${t.n} years this is distinguishable from no trend, but ${t.n} years is a short record and one unusual year can still move it.`
    : `With only ${t.n} years this is not distinguishable from no trend: the range of plausible trends runs from ${describeSlope(perDecade - interval)} to ${describeSlope(perDecade + interval)}.`
  return `${lead}, ± ${fmt(interval)} days (95% confidence interval). ${verdict}`
}

function describeSlope(perDecade: number): string {
  const size = Math.abs(perDecade)
  const text = size < 10 ? size.toFixed(1) : String(Math.round(size))
  return `${text} days ${perDecade < 0 ? "earlier" : "later"} per decade`
}

/** Index, in the pipeline's year-major block arrays, of a cell's block. */
export function blockIndex(
  row: number,
  col: number,
  yearIndex: number,
  blocks: { blockSize: number; rows: number; cols: number }
): number {
  const br = Math.floor(row / blocks.blockSize)
  const bc = Math.floor(col / blocks.blockSize)
  return yearIndex * blocks.rows * blocks.cols + br * blocks.cols + bc
}
