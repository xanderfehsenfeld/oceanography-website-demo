import { shownUnit, type UnitSystem } from "@/lib/units"

/** Helpers for a run of months counted from January of a start year. */

const MONTH_KEY = /^(\d{4})-(\d{2})$/

/** "2015-09" for a month index. */
export function monthKey(startYear: number, index: number): string {
  const year = startYear + Math.floor(index / 12)
  return `${year}-${String((index % 12) + 1).padStart(2, "0")}`
}

/** Month index for "2015-09", or null if it isn't a month in the data. */
export function monthIndex(
  key: string | null,
  startYear: number,
  monthCount: number
): number | null {
  const m = key ? MONTH_KEY.exec(key) : null
  if (!m) return null
  const month = Number(m[2])
  const index = (Number(m[1]) - startYear) * 12 + month - 1
  return month >= 1 && month <= 12 && index >= 0 && index < monthCount
    ? index
    : null
}

export const SHORT_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
]

/**
 * A monthly series cut into one 12-value series per year, for drawing the
 * years over each other. Months past the end of the data are NaN.
 */
export function splitByYear(
  values: ArrayLike<number>,
  startYear: number
): { year: number; values: Float32Array }[] {
  const out = []
  for (let start = 0; start < values.length; start += 12) {
    const year = new Float32Array(12).fill(NaN)
    for (let m = 0; m < 12 && start + m < values.length; m++)
      year[m] = values[start + m]
    out.push({ year: startYear + start / 12, values: year })
  }
  return out
}

/** An area given in km², in the reader's units */
export function formatArea(km2: number, system: UnitSystem) {
  const { name, toShown } = shownUnit("km²", system)
  return `${Math.round(toShown(km2)).toLocaleString("en-US")} ${name}`
}
