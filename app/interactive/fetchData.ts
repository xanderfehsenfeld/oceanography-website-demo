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

/**
 * Interpolates the forecast's hourly time labels (e.g. "01/11/2026 - 04PM
 * PST") to one per frame, formatted in Pacific time.
 */
export const interpolateTimes = (timeStrings: string[]): string[] => {
  const dateTimes = timeStrings.map((timeString) => {
    const dateString = timeString
      .replace("-", "")
      .replace("PM", ":00 PM")
      .replace("AM", ":00 AM")
      .replace("PST", "")

    return new Date(dateString)
  })

  return interpolateDateSegments(dateTimes).map((date) =>
    timeFormat.format(date)
  )
}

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
  }
}
