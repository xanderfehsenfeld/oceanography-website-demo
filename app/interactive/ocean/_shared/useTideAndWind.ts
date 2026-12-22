"use client"

import useSWR from "swr"

import {
  fetchForecastManifest,
  fetchLatestForecast,
  fetchMoorings,
  type ForecastManifest,
} from "@/lib/ocean/forecast"
import {
  buildTimeline,
  daysBefore,
  earlierDates,
  joinMoorings,
  type TideAndWind,
} from "@/lib/ocean/forecast-timeline"

const HOUR_MS = 3_600_000
const SWR_ONCE = { revalidateOnFocus: false, refreshInterval: 30 * 60_000 }

async function load(
  latest: ForecastManifest,
  days: number
): Promise<TideAndWind | null> {
  const earlier = await Promise.all(
    earlierDates(latest.date, days).map((date) =>
      fetchForecastManifest(date).catch(() => null)
    )
  )
  const hours = latest.regions.full?.series.temp?.surface?.hours ?? []
  const last = hours.length ? Math.round(hours[hours.length - 1]) : 72
  const timeline = buildTimeline(latest, earlier, last)
  // Extras: a page works without them, so a file that fails is a missing one
  const files = await Promise.all(
    timeline.parts.map((p) => fetchMoorings(p.manifest).catch(() => null))
  )
  return joinMoorings(timeline, files)
}

/**
 * Sea level and wind at the forecast's moorings, for the time controls and
 * maps of the forecast pages. Null while loading, and for a forecast
 * published without them: pages then show neither.
 *
 * `from` (UTC ms) is when the page's own data starts: drifters may still be
 * the day before's, and then that day's forecast is joined on. Null waits.
 */
export function useTideAndWind(from: number | null): TideAndWind | null {
  const { data: latest } = useSWR<ForecastManifest>(
    "forecast/latest",
    fetchLatestForecast,
    SWR_ONCE
  )
  const days = latest && from !== null ? daysBefore(latest, from) : 0
  const { data } = useSWR(
    latest && from !== null ? ["tide-and-wind", latest.date, days] : null,
    () => load(latest!, days),
    SWR_ONCE
  )
  return data ?? null
}

/** Hours from the start of the series, for the moment on a page's map */
export const hourOf = (series: TideAndWind, time: number) =>
  (time - series.start) / HOUR_MS
