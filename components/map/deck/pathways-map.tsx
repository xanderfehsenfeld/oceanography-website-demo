"use client"

import {
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { PickingInfo, Viewport } from "@deck.gl/core"
import { TripsLayer } from "@deck.gl/geo-layers"
import { ScatterplotLayer } from "@deck.gl/layers"

import {
  buildTrailIndex,
  pathEndFrame,
  PROJECTION_ZOOM,
  projectToLayer,
  queryDriftersAt,
} from "@/app/interactive/drifters/_pathways/trailIndex"
import { positionIndex, TrackBuffer } from "@/app/interactive/fetchData"

import { pathwaysRadiusPx } from "../map-utils"
import DeckMap, { SEA_LEVEL_OVERLAY } from "./deck-map"
import MapTextBox, { MapTextBoxPlacement } from "./map-text-box"
import { reticuleAt, reticuleLayers, ReticuleState } from "./reticule"

/** Cap on simultaneous trails, nearest first, to keep drawing smooth */
const MAX_TRAILS = 200
/** Forecast frames revealed per second of animation */
const FRAMES_PER_SECOND = 150
/** Cursor must move this far (screen px) before trails restart */
const MOVE_THRESHOLD_PX = 4
/** Trail line width, in screen pixels */
const LINE_WIDTH_PX = 2
/**
 * Path opacity. Overlapping paths blend, so routes many drifters share build
 * up to a stronger colour than ones taken by a single drifter.
 */
const LINE_ALPHA = 0.35 * 255
/** Leading dot radius, in screen pixels */
const HEAD_RADIUS_PX = 1.75
/** How often (ms) to report progress to the page while animating */
const REPORT_INTERVAL_MS = 100

type RGB = [number, number, number]
const colorsFor = (isDark: boolean) => ({
  line: (isDark ? [0, 255, 0] : [0, 100, 0]) as RGB, // lime / darkgreen
  head: (isDark ? [135, 206, 250] : [0, 0, 255]) as RGB, // lightskyblue / blue
})

export interface PathwaysSelection {
  /** Number of drifters near the cursor at the start time (after the MAX_TRAILS cap) */
  count: number
  /** Number of drifters inside the ring, before the cap */
  total: number
  /** Search radius around the cursor, in miles */
  radiusMiles: number
  /** How far the animation has progressed from the start time, in frames */
  elapsedFrames: number
  /** True once every path has reached its full drift duration */
  isComplete: boolean
}

/**
 * Where the cursor picked drifters: the reticule that was under the pointer,
 * so the ring drawn and the area searched are the same circle.
 */
export interface Origin extends ReticuleState {
  x: number
  y: number
}

/** The reticule at a screen point, sized for the pathways pages. */
export function pathwaysOriginAt(
  viewport: Viewport,
  x: number,
  y: number
): Origin | null {
  const reticule = reticuleAt(
    viewport,
    x,
    y,
    pathwaysRadiusPx(viewport.width, viewport.height)
  )
  return reticule && { ...reticule, x, y }
}

interface Trail {
  id: number
  /** Flat [lng, lat, ...] from the start frame to the end frame */
  path: Float32Array
  /** Frames since the start frame, per vertex */
  timestamps: Float32Array
}

/**
 * Hover-driven drifter pathways. Hovering the map finds the drifters that are
 * near the cursor at `startFrame`, then animates their paths forward for
 * `durationFrames`. Moving the cursor, or changing the start time or
 * duration, clears the paths and starts again. Tapping does the same on touch
 * screens.
 */
export default function PathwaysMap({
  tracks,
  startFrame,
  durationFrames,
  onLoadData,
  onSelectionChange,
  initialLat,
  initialLong,
  zoom,
  controls,
  textBox,
  textBoxContent,
}: {
  /** Every drifter's position at every frame */
  tracks: TrackBuffer
  /** Frame at which drifters are matched to the cursor position */
  startFrame: number
  /** How many frames forward from the start to draw each path */
  durationFrames: number
  onLoadData?: () => void
  onSelectionChange?: (selection: PathwaysSelection | null) => void
  initialLat: number
  initialLong: number
  /** Initial zoom (site/Leaflet scale) */
  zoom: number
  controls?: ReactNode
  /** Where on the map to place `textBoxContent` (over land) */
  textBox?: MapTextBoxPlacement
  textBoxContent?: ReactNode
}) {
  const index = useMemo(() => buildTrailIndex(tracks), [tracks])
  const endFrame = pathEndFrame(index, startFrame, durationFrames)
  const totalFrames = Math.max(endFrame - startFrame, 0)

  useEffect(() => {
    if (index.frameCount > 0) onLoadData?.()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index])

  const [origin, setOrigin] = useState<Origin | null>(null)
  const originRef = useRef<Origin | null>(null)
  originRef.current = origin
  // The ring follows the pointer on every move; `origin` (which restarts the
  // trails) only follows once the pointer has moved MOVE_THRESHOLD_PX.
  const [reticule, setReticule] = useState<ReticuleState | null>(null)
  const [progress, setProgress] = useState(0)
  const [isInteracting, setIsInteracting] = useState(false)
  const isInteractingRef = useRef(false)

  // ── which drifters ────────────────────────────────────────────────────────
  const hits = useMemo(() => {
    if (!origin || !index.frameCount) return []
    // trailIndex works in Leaflet layer units at PROJECTION_ZOOM
    const { x, y } = projectToLayer(origin.latitude, origin.longitude)
    const metersPerLayerUnit =
      (40075016.686 * Math.cos((origin.latitude * Math.PI) / 180)) /
      (256 * 2 ** PROJECTION_ZOOM)
    return queryDriftersAt(
      index,
      startFrame,
      x,
      y,
      origin.radiusMeters / metersPerLayerUnit
    )
  }, [origin, index, startFrame])
  const totalHits = hits.length
  // Nearest first, so the cap keeps the ones closest to the pointer
  const hitIds = useMemo(
    () => hits.slice(0, MAX_TRAILS).map((hit) => hit.id),
    [hits]
  )

  const trails = useMemo<Trail[]>(
    () =>
      hitIds.map((id) => {
        const n = totalFrames + 1
        const path = new Float32Array(n * 2)
        const timestamps = new Float32Array(n)
        // A drifter's frames are contiguous in `positions`
        const start = positionIndex(tracks, id, startFrame)
        path.set(tracks.positions.subarray(start, start + n * 2))
        for (let i = 0; i < n; i++) timestamps[i] = i
        return { id, path, timestamps }
      }),
    [hitIds, tracks, startFrame, totalFrames]
  )

  // Restart the animation whenever the selection or time range changes
  useEffect(() => setProgress(0), [trails])

  const isComplete = trails.length === 0 || progress >= totalFrames

  // ── animation ─────────────────────────────────────────────────────────────
  useEffect(() => {
    if (isComplete) return
    let raf = 0
    let last = performance.now()
    const tick = (now: number) => {
      const dt = now - last
      last = now
      setProgress((p) =>
        Math.min(p + (FRAMES_PER_SECOND * dt) / 1000, totalFrames)
      )
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [isComplete, totalFrames])

  // ── report to the page (throttled while animating) ────────────────────────
  const lastReport = useRef(0)
  const elapsedFrames = Math.min(Math.floor(progress), totalFrames)
  useEffect(() => {
    const now = performance.now()
    if (
      !isComplete &&
      elapsedFrames > 0 &&
      now - lastReport.current < REPORT_INTERVAL_MS
    )
      return
    lastReport.current = now
    onSelectionChange?.(
      origin
        ? {
            count: trails.length,
            total: totalHits,
            radiusMiles: origin.radiusMeters / 1609.344,
            elapsedFrames,
            isComplete,
          }
        : null
    )
  }, [
    origin,
    trails.length,
    totalHits,
    elapsedFrames,
    isComplete,
    onSelectionChange,
  ])

  // ── pointer input ─────────────────────────────────────────────────────────
  const pickAt = useCallback(
    (viewport: Viewport, x: number, y: number, restart: boolean) => {
      const next = pathwaysOriginAt(viewport, x, y)
      // setReticule(next)
      if (next && restart) setOrigin(next)
    },
    []
  )

  const onHover = useCallback(
    (info: PickingInfo) => {
      if (isInteractingRef.current || !info.viewport || info.x < 0) return
      const prev = originRef.current
      const moved =
        !prev ||
        Math.hypot(info.x - prev.x, info.y - prev.y) >= MOVE_THRESHOLD_PX
      pickAt(info.viewport, info.x, info.y, moved)
    },
    [pickAt]
  )

  // Tap support for touch devices, where there is no hover: the ring and the
  // selection stay where they were tapped until the next tap
  const onClick = useCallback(
    (info: PickingInfo) => {
      if (info.viewport && info.x >= 0)
        pickAt(info.viewport, info.x, info.y, true)
    },
    [pickAt]
  )

  // ── layers ────────────────────────────────────────────────────────────────
  const headFrame = startFrame + elapsedFrames

  return (
    <DeckMap
      initialLat={initialLat}
      initialLong={initialLong}
      zoom={zoom}
      // Pathways start flat (2D); the 3D button tilts the map
      initialPitch={0}
      onHover={onHover}
      onClick={onClick}
      onPointerLeave={() => {
        setOrigin(null)
        setReticule(null)
      }}
      onInteractingChange={(interacting) => {
        isInteractingRef.current = interacting
        setIsInteracting(interacting)
      }}
      controls={controls}
      layers={({ isDark }) => {
        const colors = colorsFor(isDark)
        return [
          new TripsLayer<Trail>({
            id: "pathways",
            parameters: SEA_LEVEL_OVERLAY,
            data: trails,
            positionFormat: "XY",
            getPath: (d) => d.path as unknown as number[],
            getTimestamps: (d) => d.timestamps as unknown as number[],
            getColor: [...colors.line, LINE_ALPHA],
            getWidth: LINE_WIDTH_PX,
            widthUnits: "pixels",
            capRounded: true,
            jointRounded: true,
            fadeTrail: false,
            currentTime: progress,
          }),
          new ScatterplotLayer<Trail>({
            id: "pathway-heads",
            parameters: SEA_LEVEL_OVERLAY,
            data: trails,
            getPosition: (d) => {
              const i = Math.min(
                headFrame - startFrame,
                d.timestamps.length - 1
              )
              return [d.path[i * 2], d.path[i * 2 + 1]]
            },
            getRadius: HEAD_RADIUS_PX,
            radiusUnits: "pixels",
            getFillColor: [...colors.head, 230],
            updateTriggers: { getPosition: headFrame },
          }),
        ]
      }}
      // Above the data, and over land too: it shows the area the paths
      // were picked from
      overlayLayers={({ isDark }) =>
        reticuleLayers(isInteracting ? null : reticule, isDark)
      }
      overlay={
        textBox && textBoxContent
          ? ({ viewport }) => (
              <MapTextBox viewport={viewport} {...textBox}>
                {textBoxContent}
              </MapTextBox>
            )
          : undefined
      }
    />
  )
}
