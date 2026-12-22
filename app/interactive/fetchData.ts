"use client"

import { buildTracks } from "./buildTracks"
import { IMapDataProps, TimesData } from "./drifters/pugetsound/types"
import { interpolateDateSegments } from "./interpolateDates"
import type { Track } from "./trackBuffer"

export {
  buildTrackBuffer,
  EMPTY_TRACKS,
  positionIndex,
  type Track,
  type TrackBuffer,
} from "./trackBuffer"

const timeFormat = new Intl.DateTimeFormat("en-US", {
  timeStyle: "short",
  dateStyle: "medium",
  timeZone: "America/Los_Angeles",
})

/** Hours to add to Pacific wall-clock time to get UTC */
const PACIFIC_OFFSET_HOURS: Record<string, number> = { PST: 8, PDT: 7 }

/**
 * The moment a forecast label such as "01/11/2026 - 04PM PST" stands for.
 *
 * The label is Pacific time. Parsing it with `new Date()` would read it in
 * the visitor's own time zone, so it is taken apart here instead.
 */
export function parseForecastLabel(label: string): Date {
  const match = label.match(
    /^\s*(\d{1,2})\/(\d{1,2})\/(\d{4})\s*-\s*(\d{1,2})\s*([AP])M\s*(PST|PDT)?\s*$/i
  )
  // An unknown format: let the browser try
  if (!match) return new Date(label)

  const [, month, day, year, hour, ampm, zone] = match
  const h = (Number(hour) % 12) + (ampm.toUpperCase() === "P" ? 12 : 0)
  const wallClock = Date.UTC(Number(year), Number(month) - 1, Number(day), h)
  const offset = zone
    ? PACIFIC_OFFSET_HOURS[zone.toUpperCase()]
    : pacificOffsetHours(wallClock)
  return new Date(wallClock + offset * 3_600_000)
}

/** Pacific time's offset from UTC, in hours, near the given moment */
function pacificOffsetHours(time: number): number {
  const hour = Number(
    new Intl.DateTimeFormat("en-US", {
      timeZone: "America/Los_Angeles",
      hour: "numeric",
      hourCycle: "h23",
    }).format(time)
  )
  return (new Date(time).getUTCHours() - hour + 24) % 24
}

/**
 * Interpolates the forecast's hourly time labels (e.g. "01/11/2026 - 04PM
 * PST") to one per frame, formatted in Pacific time.
 */
export const interpolateTimes = (timeStrings: string[]): string[] =>
  interpolateMoments(timeStrings).map((time) => timeFormat.format(time))

/** The same, as UTC milliseconds */
export const interpolateMoments = (timeStrings: string[]): number[] =>
  interpolateDateSegments(timeStrings.map(parseForecastLabel)).map((date) =>
    date.getTime()
  )

interface ILiveoceanDataEndpointResponse {
  name: string
  date_of_query: string
  drifters_forecast: Track[]
  tracks_filename: string
  times: TimesData[]
}

export const fetchData = async (
  tracksFilename: string,
  timesFilename: string
): Promise<IMapDataProps> => {
  const response = await fetch(
    `/api/forecast/drifters/${tracksFilename}-${timesFilename}`
  )
  if (!response.ok) {
    throw new Error(
      `Drifter forecast request failed: ${response.status} ${response.statusText}`
    )
  }

  const { drifters_forecast: driftersForecast, times } =
    (await response.json()) as ILiveoceanDataEndpointResponse

  return {
    tracks: await buildTracks(driftersForecast),
    times: interpolateTimes(times[0].t),
    moments: interpolateMoments(times[0].t),
  }
}
