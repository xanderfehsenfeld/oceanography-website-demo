import useSWR from "swr"

import { IMapDataProps } from "./drifters/pugetsound/types"
import { EMPTY_TRACKS, fetchData } from "./fetchData"

export const fetchDataKey = (tracksFilename: string, timesFilename: string) =>
  [`fetchData`, tracksFilename, timesFilename] as const

const NO_MOMENTS: number[] = []

/** A drifter forecast, interpolated for playback */
export const useFetchData = (
  tracksFilename: string,
  timesFilename: string
): IMapDataProps & { isLoading: boolean } => {
  const { isLoading, data } = useSWR(
    fetchDataKey(tracksFilename, timesFilename),
    ([, tracks, times]) => fetchData(tracks, times)
  )

  return {
    tracks: data?.tracks ?? EMPTY_TRACKS,
    times: data?.times ?? [],
    moments: data?.moments ?? NO_MOMENTS,
    isLoading,
  }
}
