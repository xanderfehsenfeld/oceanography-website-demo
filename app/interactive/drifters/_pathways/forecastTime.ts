const MONTHS = [
  "jan",
  "feb",
  "mar",
  "apr",
  "may",
  "jun",
  "jul",
  "aug",
  "sep",
  "oct",
  "nov",
  "dec",
]

/**
 * Parse a forecast time label as produced by fetchData
 * (`Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" })`,
 * e.g. "Aug 1, 2026, 5:00 PM") into a comparable millisecond value.
 *
 * Avoids `new Date(label)`: engines disagree on parsing this format, and newer
 * ICU versions put a narrow no-break space before AM/PM. The result treats the
 * wall-clock time as UTC, which is fine for differences between labels.
 */
export function parseForecastTime(label: string): number | null {
  const match = label.match(
    /^([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(\d{4}),?\s+(\d{1,2}):(\d{2})\s*([AP])\.?M\.?$/i
  )
  if (!match) return null

  const [, mon, day, year, hour, minute, ampm] = match
  const month = MONTHS.indexOf(mon.toLowerCase())
  if (month < 0) return null

  let h = Number(hour) % 12
  if (ampm.toUpperCase() === "P") h += 12

  return Date.UTC(Number(year), month, Number(day), h, Number(minute))
}

/**
 * Hours between consecutive frames, assuming evenly spaced frames, or null if
 * the labels can't be parsed.
 */
export function hoursPerFrame(times: string[]): number | null {
  if (times.length < 2) return null
  const start = parseForecastTime(times[0])
  const end = parseForecastTime(times[times.length - 1])
  if (start === null || end === null || end <= start) return null
  return (end - start) / 3_600_000 / (times.length - 1)
}

/** "45 min", "6 hours", "1 day 6 hours" */
export function formatDuration(hours: number): string {
  if (hours < 1) {
    const minutes = Math.round(hours * 60)
    return `${minutes} min`
  }
  const rounded = Math.round(hours)
  const days = Math.floor(rounded / 24)
  const rest = rounded % 24
  const h = (n: number) => `${n} ${n === 1 ? "hour" : "hours"}`
  if (days === 0) return h(rest)
  const d = `${days} ${days === 1 ? "day" : "days"}`
  return rest === 0 ? d : `${d} ${h(rest)}`
}
