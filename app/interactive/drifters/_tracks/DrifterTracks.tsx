"use client"

import { ReactNode, useEffect, useMemo, useState } from "react"

import { Skeleton } from "@/components/ui/skeleton"
import ClientMapView from "@/components/map/client-map-view"
import { MapPanel } from "@/components/map/map-panel"
import TimeControls from "@/components/map/time-controls"

import { useFetchData } from "../../useFetchData"
import { IDataFileNames } from "../pugetsound/types"
import { usePlayback } from "../usePlayback"

/**
 * A drifter tracks page: the map of one forecast's drifters with its time
 * slider, and the page's own text (`children`) beside it.
 */
export default function DrifterTracks({
  children,
  dataFilenames,
  initialLat,
  initialLong,
  initialZoomLevel,
  speedMultiplier,
  showAllLines,
}: {
  children: ReactNode
  dataFilenames: IDataFileNames
  initialLat: number
  initialLong: number
  initialZoomLevel: number
  /** Playback runs this many times faster */
  speedMultiplier?: number
  /** Draw every drifter's whole track from the start */
  showAllLines?: boolean
}) {
  const {
    isLoading: isLoadingTracks,
    times,
    tracks,
  } = useFetchData(dataFilenames.tracks, dataFilenames.times)

  const [playbackSpeed, setPlaybackSpeed] = useState(0)
  const maxSliderValue = tracks.frameCount - 1

  const [sliderValue, setSliderValue] = usePlayback(
    playbackSpeed,
    maxSliderValue,
    speedMultiplier
  )
  const [isLoadingRender, setIsLoadingRender] = useState(true)

  const isLoading = isLoadingTracks || isLoadingRender

  const timeDeltaMS = useMemo(() => {
    const start = new Date(times[0])
    const end = new Date(times[1])

    return end.getTime() - start.getTime()
  }, [times])

  // Start playing once the data is drawn
  useEffect(() => {
    if (isLoading) {
      setPlaybackSpeed(0)
      setSliderValue(0)
    } else {
      setPlaybackSpeed(1)
    }
  }, [isLoading])

  return (
    <div className="gap-4 lg:flex">
      <ClientMapView
        frame={sliderValue}
        timeDeltaMS={timeDeltaMS}
        onLoadData={() => setIsLoadingRender(false)}
        initialLat={initialLat}
        initialLong={initialLong}
        zoom={initialZoomLevel}
        tracks={tracks}
        isPlaying={playbackSpeed !== 0}
        showAllLines={showAllLines}
        controls={
          <MapPanel className="flex flex-col gap-2 p-4 pb-6">
            <Skeleton loading={isLoading}>
              <h3 className="text-lg font-semibold">
                Time Slider: {times[sliderValue]}
              </h3>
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
