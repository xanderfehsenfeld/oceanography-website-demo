"use client"

import { ReactNode, useState } from "react"
import dynamic from "next/dynamic"

import { shownUnit } from "@/lib/units"
import { Skeleton } from "@/components/ui/skeleton"
import { Slider } from "@/components/ui/slider"
import SliderTide from "@/components/charts/slider-tide"
import TideLine from "@/components/charts/tide-line"
import { ClientMapViewLoadingSkeleton } from "@/components/map/client-map-view"
import type { MapCamera, MapFocus } from "@/components/map/deck/deck-map"
import { DRIFT_RAMP_CSS } from "@/components/map/deck/drifter-style"
import type { LandPanel } from "@/components/map/deck/land/land-overlay"
import type { PathwaysSelection } from "@/components/map/deck/pathways-map"
import { MapPanel } from "@/components/map/map-panel"
import { useUnitSystem } from "@/components/settings/unit-system"
import ExplorerLayout, {
  type PageAbout,
} from "@/app/interactive/ocean/_shared/ExplorerLayout"
import { DRIFT_CHECK } from "@/app/interactive/ocean/_shared/modelCheck"

import { useFetchData } from "../../useFetchData"
import type { DrifterArea } from "../areas"
import { useDrifterTide } from "../useDrifterTide"
import {
  formatDuration,
  hoursPerFrame as getHoursPerFrame,
} from "./forecastTime"
import PathSummaryCard from "./PathSummaryCard"

// deck.gl needs WebGL, so the map only renders in the browser
const PathwaysMap = dynamic(
  () => import("@/components/map/deck/pathways-map"),
  {
    ssr: false,
    loading: ClientMapViewLoadingSkeleton,
  }
)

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
  const system = useUnitSystem()
  if (!selection) {
    return (
      <p>
        Hover over the water (or tap on a touch screen) to see where drifters
        near that spot at the drift start go next. Click to hold a spot.
      </p>
    )
  }

  const unit = shownUnit("km", system)
  const distance = (km: number) => unit.text(km, unit.toShown(km) < 1 ? 2 : 1)
  const radius = distance(selection.radiusKm)
  const duration = selection.isComplete
    ? `Showing ${formatDuration(durationHours)} of drift.`
    : `Drifting for ${formatDuration(selection.elapsedFrames * hoursPerFrame)}…`
  const hold = selection.isLocked
    ? " Held here: click to let go."
    : " Click to hold."

  const water = selection.isByWater ? " by water" : ""
  if (!selection.count)
    return (
      <p>No drifters in water joined to this spot at the drift start.{hold}</p>
    )

  // Too few drifters round the pointer: the map took the nearest ones
  if (selection.reachKm > selection.radiusKm) {
    return (
      <p>
        The <strong>{selection.count}</strong> drifters nearest this spot at the
        drift start, up to {distance(selection.reachKm)} away{water}. {duration}
        {hold}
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
      within {radius} at the drift start
      {selection.isByWater && ", on this side of any land"}. {duration}
      {hold}
    </p>
  )
}

/** What the colours along the paths mean */
function DriftLegend({ durationHours }: { durationHours: number }) {
  return (
    <div className="mt-2" data-testid="drift-legend">
      <div
        className="h-1.5 rounded-full"
        style={{ backgroundImage: DRIFT_RAMP_CSS }}
      />
      <div className="mt-0.5 flex justify-between gap-2">
        <span>Drift start</span>
        <span>{formatDuration(durationHours)} later</span>
      </div>
    </div>
  )
}

/**
 * The paths of the drifters near the pointer, in one area's forecast. The
 * area can change: the map stays, and flies to `focus`.
 */
export default function DrifterPathways({
  children,
  about,
  area,
  camera = area.camera,
  focus,
  onCamera,
  switches,
}: {
  children: ReactNode
  about: PageAbout
  area: DrifterArea
  /** Where the map opens, if not at the area's own camera */
  camera?: MapCamera
  focus?: MapFocus | null
  onCamera?: (camera: MapCamera) => void
  /** The page's switches, as a panel on the map */
  switches?: LandPanel
}) {
  const dataFilenames = area.files
  const { lat: initialLat, lng: initialLong } = area.camera
  const {
    isLoading: isLoadingTracks,
    times,
    moments,
    tracks,
  } = useFetchData(dataFilenames.tracks, dataFilenames.times)

  const [isLoadingRender, setIsLoadingRender] = useState(true)
  const isLoading = isLoadingTracks || isLoadingRender

  const [selection, setSelection] = useState<PathwaysSelection | null>(null)
  const onLoadData = () => setIsLoadingRender(false)

  // The slider works in whole hours; frames are interpolated (several per hour)
  const { frameCount } = tracks
  const hoursPerFrame =
    getHoursPerFrame(times) ?? 72 / Math.max(frameCount - 1, 1)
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

  // The tide and wind at the moment the paths have been drawn to
  const tide = useDrifterTide(
    moments,
    Math.min(startFrame + (selection?.elapsedFrames ?? 0), endFrame),
    { lat: initialLat, lng: initialLong }
  )

  return (
    <ExplorerLayout
      about={{ ...about, check: DRIFT_CHECK }}
      map={
        <PathwaysMap
          tracks={tracks}
          startFrame={startFrame}
          durationFrames={endFrame - startFrame}
          onLoadData={onLoadData}
          onSelectionChange={setSelection}
          initialLat={camera.lat}
          initialLong={camera.lng}
          zoom={camera.zoom}
          focus={focus}
          onCamera={onCamera}
          wind={tide?.wind}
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
                <div className="space-y-1">
                  {tide && (
                    <>
                      <TideLine mooring={tide.mooring} hour={tide.hour} />
                      <SliderTide
                        {...tide.slider}
                        chosen={[moments[startFrame], moments[endFrame]]}
                      />
                    </>
                  )}
                  <Slider
                    value={[startHours, endHours]}
                    min={0}
                    max={totalHours}
                    step={1}
                    minStepsBetweenThumbs={1}
                    onValueChange={([start, end]) => setRange([start, end])}
                    thumbs={[
                      {
                        "aria-label": "Drift start",
                        "aria-valuetext": startLabel,
                      },
                      { "aria-label": "Drift end", "aria-valuetext": endLabel },
                    ]}
                  />
                </div>
              </Skeleton>
            </MapPanel>
          }
          landPanels={[
            ...(switches ? [switches] : []),
            {
              id: "status",
              // The answer to what is under the pointer: always on the map
              priority: 1,
              // A fixed size: the text changes with every drifter pointed
              // at, and the box must not move about the land with it
              content: (
                <div
                  className="min-h-28 w-44 text-xs leading-snug in-data-filling:in-data-[placement=land]:min-h-20 in-data-filling:in-data-[placement=land]:w-full"
                  data-testid="pathways-status"
                >
                  <p className="mb-1 font-semibold">Drifter Pathways</p>
                  {isLoading ? (
                    <p>Loading drifter tracks…</p>
                  ) : (
                    <PathwaysStatus
                      selection={selection}
                      hoursPerFrame={hoursPerFrame}
                      durationHours={durationHours}
                    />
                  )}
                  {!isLoading && <DriftLegend durationHours={durationHours} />}
                </div>
              ),
            },
            {
              id: "path-summary",
              title: "Path summary",
              // About what is under the pointer, as the status is
              priority: 1,
              content: (
                <PathSummaryCard
                  tracks={tracks}
                  drifterIds={selection?.drifterIds}
                  startFrame={startFrame}
                  endFrame={endFrame}
                  hoursPerFrame={hoursPerFrame}
                />
              ),
            },
          ]}
        />
      }
    >
      {children}
    </ExplorerLayout>
  )
}
