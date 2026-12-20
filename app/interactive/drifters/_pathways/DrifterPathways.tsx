"use client"

import { ReactNode, useCallback, useMemo, useState } from "react"
import dynamic from "next/dynamic"

import { Skeleton } from "@/components/ui/skeleton"
import { Slider } from "@/components/ui/slider"
import { ClientMapViewLoadingSkeleton } from "@/components/map/client-map-view"
import type { MapTextBoxPlacement } from "@/components/map/deck/map-text-box"
import { MapPanel } from "@/components/map/map-panel"
import ExplorerLayout from "@/app/interactive/ocean/_shared/ExplorerLayout"
import type { PathwaysSelection } from "@/components/map/deck/pathways-map"

import { useFetchData } from "../../useFetchData"
import { IDataFileNames } from "../pugetsound/types"
import {
  formatDuration,
  hoursPerFrame as getHoursPerFrame,
} from "./forecastTime"

// deck.gl needs WebGL, so the map only renders in the browser
const PathwaysMap = dynamic(() => import("@/components/map/deck/pathways-map"), {
  ssr: false,
  loading: ClientMapViewLoadingSkeleton,
})

const DEFAULT_DURATION_HOURS = 24

/** "Dec 17, 2026, 4:00 PM" -> "Dec 17, 4:00 PM" */
const withoutYear = (label = "") => label.replace(/,\s*\d{4},/, ",")

function PathwaysStatus({
  selection,
  hoursPerFrame,
  durationHours,
}: {
  selection: PathwaysSelection | null
  hoursPerFrame: number
  durationHours: number
}) {
  if (!selection) {
    return (
      <p>
        Hover over the water (or tap on a touch screen) to see where drifters
        near that spot at the drift start go next.
      </p>
    )
  }

  const radius = `${selection.radiusMiles.toFixed(selection.radiusMiles < 1 ? 2 : 1)} mi`

  if (selection.count === 0) {
    return (
      <p>
        No drifters within {radius} of this spot at the drift start. Try another
        spot, zooming out, or a different start time.
      </p>
    )
  }

  return (
    <p>
      {selection.total > selection.count ? (
        // More drifters in the ring than are drawn
        <>
          Showing the nearest <strong>{selection.count}</strong> of{" "}
          {selection.total} drifters
        </>
      ) : (
        <>
          <strong>{selection.count}</strong>{" "}
          {selection.count === 1 ? "drifter" : "drifters"}
        </>
      )}{" "}
      within {radius} at the drift start.{" "}
      {selection.isComplete
        ? `Showing ${formatDuration(durationHours)} of drift.`
        : `Drifting for ${formatDuration(selection.elapsedFrames * hoursPerFrame)}…`}
    </p>
  )
}

export default function DrifterPathways({
  children,
  dataFilenames,
  initialLat,
  initialLong,
  initialZoomLevel,
  textBox,
}: {
  children: ReactNode
  dataFilenames: IDataFileNames
  initialLat: number
  initialLong: number
  initialZoomLevel: number
  /** Where on the map to place the description/status box (over land) */
  textBox: MapTextBoxPlacement
}) {
  const {
    isLoading: isLoadingTracks,
    times,
    points,
  } = useFetchData(dataFilenames.tracks, dataFilenames.times)

  const [isLoadingRender, setIsLoadingRender] = useState(true)
  const isLoading = isLoadingTracks || isLoadingRender

  const [selection, setSelection] = useState<PathwaysSelection | null>(null)
  const onLoadData = useCallback(() => setIsLoadingRender(false), [])

  // The slider works in whole hours; frames are interpolated (several per hour)
  const frameCount = points.length
  const hoursPerFrame = useMemo(
    // If labels can't be parsed, fall back to the 3-day forecast length
    () => getHoursPerFrame(times) ?? 72 / Math.max(frameCount - 1, 1),
    [times, frameCount]
  )
  const totalHours = Math.max(Math.round((frameCount - 1) * hoursPerFrame), 1)
  const toFrame = (hours: number) =>
    Math.min(Math.round(hours / hoursPerFrame), Math.max(frameCount - 1, 0))

  const [[startHours, endHours], setRange] = useState<[number, number]>([
    0,
    DEFAULT_DURATION_HOURS,
  ])
  const durationHours = endHours - startHours
  const startFrame = toFrame(startHours)
  const endFrame = toFrame(endHours)

  const startLabel = withoutYear(times[startFrame])
  const endLabel = withoutYear(times[endFrame])

  return (
    <ExplorerLayout
      map={
      <PathwaysMap
        points={points}
        startFrame={startFrame}
        durationFrames={endFrame - startFrame}
        onLoadData={onLoadData}
        onSelectionChange={setSelection}
        initialLat={initialLat}
        initialLong={initialLong}
        zoom={initialZoomLevel}
        controls={
          <MapPanel
            className="flex flex-col gap-2 px-4 pt-2 pb-4"
            // Keep slider drags from panning the map
            onPointerMove={(e) => e.stopPropagation()}
          >
            <Skeleton loading={isLoading}>
              <div
                className="flex flex-wrap items-baseline justify-between gap-x-3 text-xs"
                data-testid="drift-range"
              >
                <span>
                  <span className="font-semibold">Drift</span> {startLabel} →{" "}
                  {endLabel}
                </span>
                <span className="font-semibold">
                  {formatDuration(durationHours)}
                </span>
              </div>
            </Skeleton>
            <Skeleton loading={isLoading}>
              {/* Two thumbs: drift start and drift end, in whole hours */}
              <Slider
                value={[startHours, endHours]}
                min={0}
                max={totalHours}
                step={1}
                minStepsBetweenThumbs={1}
                onValueChange={([start, end]) => setRange([start, end])}
                thumbs={[
                  { "aria-label": "Drift start", "aria-valuetext": startLabel },
                  { "aria-label": "Drift end", "aria-valuetext": endLabel },
                ]}
              />
            </Skeleton>
          </MapPanel>
        }
        textBox={textBox}
        textBoxContent={
          <div
            className="map-surface border p-2 text-[11px] leading-snug shadow-sm"
            data-testid="pathways-status"
          >
            <p className="mb-1 text-[12px] font-semibold">Drifter Pathways</p>
            {isLoading ? (
              <p>Loading drifter tracks…</p>
            ) : (
              <PathwaysStatus
                selection={selection}
                hoursPerFrame={hoursPerFrame}
                durationHours={durationHours}
              />
            )}
          </div>
        }
      />
      }
    >
      {children}
    </ExplorerLayout>
  )
}
