"use client"

import { ReactNode, useEffect, useMemo, useState } from "react"

import { Skeleton } from "@/components/ui/skeleton"
import ClientMapView from "@/components/map/client-map-view"
import { MapPanel } from "@/components/map/map-panel"
import TimeControls from "@/components/map/time-controls"

import ExplorerLayout, {
  EXPLORER_MAP_HEIGHT,
  type PageAbout,
} from "../../ocean/_shared/ExplorerLayout"
import { useFetchData } from "../../useFetchData"
import { IDataFileNames } from "../pugetsound/types"
import { usePlayback } from "../usePlayback"

/**
 * A drifter tracks page: the map of one forecast's drifters with its time
 * slider filling the window, and the page's own text (`children`) in a drawer.
 */
export default function DrifterTracks({
  children,
  about,
  dataFilenames,
  initialLat,
  initialLong,
  initialZoomLevel,
  speedMultiplier,
  showAllLines,
}: {
  children: ReactNode
  about: PageAbout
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
    <ExplorerLayout
      about={about}
      map={
        <ClientMapView
          heightClassName={EXPLORER_MAP_HEIGHT}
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
            // One row: the map keeps the space
            <MapPanel className="flex flex-col gap-x-4 gap-y-2 px-3 py-2 lg:flex-row lg:items-center">
              <Skeleton loading={isLoading}>
                <strong
                  className="shrink-0 text-sm tabular-nums lg:w-44"
                  data-testid="time-label"
                >
                  {times[sliderValue]}
                </strong>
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
      }
    >
      {children}
    </ExplorerLayout>
  )
}
