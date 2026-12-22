/**
 * When the day's forecast reached the LiveOcean group's public bucket, read
 * from the files themselves (their Last-Modified header, through the rewrite
 * in next.config.mjs). There is no published timetable: the next files are
 * expected a day after the last ones, which is what a daily run does.
 */

/** The files arrive in these steps; one file stands for each */
export const FORECAST_BATCHES = [
  {
    id: "region",
    label: "Full region and Puget Sound",
    file: "Phab_full_salt_top.mp4",
  },
  { id: "drifters", label: "Puget Sound drifters", file: "PS_tracks.json" },
  {
    id: "willapa",
    label: "Willapa and Grays Harbor",
    file: "wgh0_tracks.json",
  },
  { id: "south", label: "South Puget Sound", file: "P1_Psouth_salt_top.mp4" },
] as const

const HOUR_MS = 3_600_000
export const DAY_MS = 24 * HOUR_MS
/** The runs do not take the same time every day */
const LATE_AFTER_MS = 3 * HOUR_MS

export interface BatchTime {
  id: string
  label: string
  updatedAt: number
}

export interface ForecastStatus {
  batches: BatchTime[]
  /** The newest file */
  latest: BatchTime
  /** What should come next, and about when */
  next: BatchTime & { expectedAt: number }
  /** `due`: it could come any minute; `late`: it should have come */
  state: "waiting" | "due" | "late"
}

export function forecastStatus(
  batches: BatchTime[],
  now: number
): ForecastStatus | null {
  if (!batches.length) return null
  const latest = batches.reduce((a, b) => (b.updatedAt > a.updatedAt ? b : a))
  const oldest = batches.reduce((a, b) => (b.updatedAt < a.updatedAt ? b : a))
  const expectedAt = oldest.updatedAt + DAY_MS
  return {
    batches,
    latest,
    next: { ...oldest, expectedAt },
    state:
      now < expectedAt
        ? "waiting"
        : now < expectedAt + LATE_AFTER_MS
          ? "due"
          : "late",
  }
}

export async function fetchBatchTimes(): Promise<BatchTime[]> {
  const found = await Promise.all(
    FORECAST_BATCHES.map(async ({ id, label, file }) => {
      try {
        const response = await fetch(`/api/liveocean-web/${file}`, {
          method: "HEAD",
          cache: "no-store",
        })
        const updatedAt = Date.parse(
          response.headers.get("last-modified") ?? ""
        )
        return response.ok && updatedAt ? { id, label, updatedAt } : null
      } catch {
        return null
      }
    })
  )
  const batches = found.filter((batch) => batch !== null)
  if (!batches.length) throw new Error("No forecast file could be found")
  return batches
}

const PACIFIC = { timeZone: "America/Los_Angeles" } as const
const dayKey = new Intl.DateTimeFormat("en-CA", PACIFIC)
const clock = new Intl.DateTimeFormat("en-US", {
  ...PACIFIC,
  hour: "numeric",
  minute: "2-digit",
})
const shortDate = new Intl.DateTimeFormat("en-US", {
  ...PACIFIC,
  weekday: "short",
  month: "short",
  day: "numeric",
})

/** "Today, 6:55 AM", in Pacific time */
export function formatWhen(at: number, now: number): string {
  const days = Math.round(
    (Date.parse(dayKey.format(at)) - Date.parse(dayKey.format(now))) / DAY_MS
  )
  const day =
    days === 0
      ? "Today"
      : days === -1
        ? "Yesterday"
        : days === 1
          ? "Tomorrow"
          : shortDate.format(at)
  return `${day}, ${clock.format(at)}`
}

/** "3 hours", "25 minutes": how far apart two times are */
export function formatSpan(ms: number): string {
  const minutes = Math.max(1, Math.round(Math.abs(ms) / 60_000))
  const say = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`
  if (minutes < 60) return say(minutes, "minute")
  const hours = Math.round(minutes / 60)
  return hours < 48 ? say(hours, "hour") : say(Math.round(hours / 24), "day")
}
