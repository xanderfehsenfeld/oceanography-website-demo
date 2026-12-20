"use client"

import { ReactNode, useEffect, useMemo, useState } from "react"
import useSWR, { preload } from "swr"

import { Skeleton } from "@/components/ui/skeleton"
import ClientMapView from "@/components/map/client-map-view"
import { MapPanel } from "@/components/map/map-panel"
import TimeControls from "@/components/map/time-controls"

import { fetchPoints, fetchTimes } from "../../fetchData"
import { useFetchData } from "../../useFetchData"
import { IDataFileNames } from "../pugetsound/types"
import { usePlayback } from "../usePlayback"

const initialZoomLevel = 9
const initialLat = 46.725
const initialLong = -124.05

export const dataFilenames: IDataFileNames = {
  tracks: "wgh0_tracks.json",
  times: "wgh0_times.json",
}

// preload(dataFilenames.times, fetchTimes)
// preload(dataFilenames.tracks, fetchPoints)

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
    maxSliderValue
  )
  const [isLoadingRender, setIsLoadingRender] = useState(true)

  const isLoading = isLoadingTracks || isLoadingRender

  useEffect(() => {
    if (isLoading) {
      setPlaybackSpeed(0)
      setSliderValue(0)
    } else {
      setPlaybackSpeed(1)
    }
  }, [isLoading])

  const displayValue = times[sliderValue]
  const timeDeltaMS = useMemo(() => {
    const start = new Date(times[0])
    const end = new Date(times[1])

    return end.getTime() - start.getTime()
  }, [times])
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
        showAllLines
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
