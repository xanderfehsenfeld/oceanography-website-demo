"use client"

import { ReactNode, useCallback, useEffect, useMemo, useState } from "react"
import useSWR, { preload } from "swr"

import { Skeleton } from "@/components/ui/skeleton"
import ClientMapView from "@/components/map/client-map-view"
import { MapPanel } from "@/components/map/map-panel"
import TimeControls from "@/components/map/time-controls"

import { fetchData, fetchPoints, fetchTimes } from "../../fetchData"
import { useFetchData } from "../../useFetchData"
import { usePlayback } from "../usePlayback"
import { IDataFileNames } from "./types"

const initialZoomLevel = 8
const initialLat = 48
const initialLong = -123

export const dataFilenames: IDataFileNames = {
  tracks: "PS_tracks.json",
  times: "PS_times.json",
}

function DriftersPugetSound({ children }: { children: ReactNode }) {
  const {
    isLoading: isLoadingTracks,
    times,
    points,
  } = useFetchData(dataFilenames.tracks, dataFilenames.times)

  const [playbackSpeed, setPlaybackSpeed] = useState(0)
  const maxSliderValue = points.length - 1

  const [sliderValue, setSliderValue] = usePlayback(
    playbackSpeed,
    maxSliderValue,
    4
  )
  const [isLoadingRender, setIsLoadingRender] = useState(true)

  const isLoading = isLoadingTracks || isLoadingRender

  const timeDeltaMS = useMemo(() => {
    const start = new Date(times[0])
    const end = new Date(times[1])

    return end.getTime() - start.getTime()
  }, [times])

  useEffect(() => {
    if (isLoading) {
      setPlaybackSpeed(0)
      setSliderValue(0)
    } else {
      setPlaybackSpeed(1)
    }
  }, [isLoading])

  const displayValue = times[sliderValue]

  return (
    <div className="gap-4 lg:flex">
      <ClientMapView
        frame={sliderValue}
        timeDeltaMS={timeDeltaMS}
        onLoadData={() => setIsLoadingRender(false)}
        initialLat={initialLat}
        initialLong={initialLong}
        zoom={initialZoomLevel}
        allPoints={points}
        isPlaying={playbackSpeed !== 0}
        controls={
          <MapPanel className="flex flex-col gap-2 p-4 pb-6">
            <Skeleton loading={isLoading}>
              <h3 className="text-lg font-semibold">Time Slider: {displayValue}</h3>
            </Skeleton>
            <TimeControls
              isLoading={isLoading}
              value={sliderValue}
              onPlaybackChange={setPlaybackSpeed}
              maxSliderValue={maxSliderValue}
              onSliderChange={(v) => {
                setPlaybackSpeed(0)
                setSliderValue(v)
              }}
              playbackSpeed={playbackSpeed}
            />
          </MapPanel>
        }
      />
      <div className="flex-1 gap-2">{children}</div>
    </div>
  )
}

export default DriftersPugetSound
