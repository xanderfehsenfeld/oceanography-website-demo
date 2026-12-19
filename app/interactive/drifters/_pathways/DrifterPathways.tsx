"use client"

import {
  ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react"
import dynamic from "next/dynamic"
import { Skeleton, Slider } from "@radix-ui/themes"
import { useTheme } from "next-themes"

import ClientMapView from "@/components/map/client-map-view"
import type { MapTextBoxPlacement } from "@/components/map/map-text-box"
import type { PathwaysSelection } from "@/components/map/pathways-overlay"

import { useFetchData } from "../../useFetchData"
import { IDataFileNames } from "../pugetsound/types"
import {
  formatDuration,
  hoursPerFrame as getHoursPerFrame,
} from "./forecastTime"

// Leaflet/PIXI touch `window` on import, so load map layers client-side only
const PathwaysOverlay = dynamic(
  () => import("@/components/map/pathways-overlay"),
  { ssr: false }
)
const MapTextBox = dynamic(() => import("@/components/map/map-text-box"), {
  ssr: false,
})

const DEFAULT_DURATION_HOURS = 24

/** "Dec 17, 2026, 4:00 PM" -> "Dec 17, 4:00 PM" */
const withoutYear = (label = "") => label.replace(/,\s*\d{4},/, ",")

/**
 * One slider with two handles: drift start and drift end, in whole hours.
 *
 * Radix Themes' Slider doesn't forward props to its thumbs (the elements with
 * role="slider"), and Radix labels a two-thumb slider "Minimum"/"Maximum",
 * re-applying aria-label on every render. aria-labelledby takes precedence
 * over aria-label and Radix leaves it alone, so point each thumb at a hidden
 * label instead.
 */
function DriftRangeSlider({
  value,
  max,
  startLabel,
  endLabel,
  onChange,
}: {
  value: [number, number]
  max: number
  startLabel: string
  endLabel: string
  onChange: (value: [number, number]) => void
}) {
  const id = useId()
  const rootRef = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const thumbs = rootRef.current?.querySelectorAll('[role="slider"]') ?? []
    const valueTexts = [startLabel, endLabel]
    thumbs.forEach((thumb, i) => {
      thumb.setAttribute("aria-labelledby", `${id}-${i}`)
      thumb.setAttribute("aria-valuetext", valueTexts[i])
    })
  })

  return (
    <>
      <span id={`${id}-0`} className="sr-only">
        Drift start
      </span>
      <span id={`${id}-1`} className="sr-only">
        Drift end
      </span>
      <Slider
        ref={rootRef}
        size="1"
        className="cursor-grab"
        value={value}
        min={0}
        max={max}
        step={1}
        minStepsBetweenThumbs={1}
        onValueChange={([start, end]) => onChange([start, end])}
      />
    </>
  )
}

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
      <strong>{selection.count}</strong>{" "}
      {selection.count === 1 ? "drifter" : "drifters"} within {radius} at the
      drift start.{" "}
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

  const { theme } = useTheme()

  return (
    <div className="gap-4 lg:flex">
      <ClientMapView
        initialLat={initialLat}
        initialLong={initialLong}
        zoom={initialZoomLevel}
        circles={[]}
        controls={
          <div className={theme === "dark" ? "" : "dark"}>
            <div
              className="flex flex-col gap-2 border bg-background px-4 pt-2 pb-4 text-foreground"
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
                <DriftRangeSlider
                  value={[startHours, endHours]}
                  max={totalHours}
                  startLabel={startLabel}
                  endLabel={endLabel}
                  onChange={setRange}
                />
              </Skeleton>
            </div>
          </div>
        }
      >
        {frameCount > 0 && (
          <>
            <PathwaysOverlay
              points={points}
              startFrame={startFrame}
              durationFrames={endFrame - startFrame}
              onLoadData={onLoadData}
              onSelectionChange={setSelection}
            />
            <MapTextBox {...textBox}>
              <div
                className="border border-black bg-background/85 p-2 text-[11px] leading-snug text-foreground shadow-sm dark:border-white"
                data-testid="pathways-status"
              >
                <p className="mb-1 text-[12px] font-semibold">
                  Drifter Pathways
                </p>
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
            </MapTextBox>
          </>
        )}
      </ClientMapView>
      <div className="flex-1 gap-2">{children}</div>
    </div>
  )
}
