"use client"

import { IMapDataProps, TimesData } from "./drifters/pugetsound/types"
import { interpolatedFrameCount, sampleSpline } from "./interpolate"
import { interpolateDateSegments } from "./interpolateDates"

/** One drifter's forecast positions, as the data service sends them */
export interface Track {
  /** Longitudes (the service sends them as strings, e.g. "-122.895") */
  x: (number | string)[]
  /** Latitudes */
  y: (number | string)[]
}

/**
 * Every drifter's interpolated positions in one flat array.
 *
 * Drifter-major: the `[lng, lat]` of drifter `d` at frame `f` is at
 * `positions[(d * frameCount + f) * 2]`, so each drifter's track is one
 * contiguous run.
 */
export interface TrackBuffer {
  frameCount: number
  drifterCount: number
  positions: Float32Array
}

export const EMPTY_TRACKS: TrackBuffer = {
  frameCount: 0,
  drifterCount: 0,
  positions: new Float32Array(0),
}

/** Index into `positions` of drifter `drifter`'s longitude at `frame` */
export const positionIndex = (
  { frameCount }: TrackBuffer,
  drifter: number,
  frame: number
) => (drifter * frameCount + frame) * 2

/**
 * Interpolates every track (see `sampleSpline`) straight into a
 * `TrackBuffer`. Tracks normally all have the same number of points; a
 * shorter one holds its last position to the end.
 */
export const buildTrackBuffer = (tracks: Track[]): TrackBuffer => {
  const pointCount = (t: Track) => Math.min(t.x.length, t.y.length)
  const drifterCount = tracks.length
  const frameCount = interpolatedFrameCount(
    tracks.reduce((max, t) => Math.max(max, pointCount(t)), 0)
  )
  if (!frameCount) return EMPTY_TRACKS

  const positions = new Float32Array(drifterCount * frameCount * 2)

  for (let d = 0; d < drifterCount; d++) {
    const start = d * frameCount * 2
    const end = start + frameCount * 2
    const written = sampleSpline(tracks[d].x, tracks[d].y, positions, start)

    if (written === 0) {
      positions.fill(NaN, start, end)
    } else {
      const last = start + (written - 1) * 2
      for (let i = last + 2; i < end; i += 2) {
        positions[i] = positions[last]
        positions[i + 1] = positions[last + 1]
      }
    }
  }

  return { frameCount, drifterCount, positions }
}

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
    tracks: buildTrackBuffer(driftersForecast),
    times: interpolateTimes(times[0].t),
  }
}
