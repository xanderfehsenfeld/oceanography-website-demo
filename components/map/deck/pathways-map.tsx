"use client"

import {
  ReactNode,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react"
import { PickingInfo, Viewport } from "@deck.gl/core"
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
import { metersPerPixel } from "./ants-layer"
import DeckMap, { SEA_LEVEL_OVERLAY } from "./deck-map"
import { driftPathLayer } from "./drifter-layers"
import {
  DRIFT_RAMP,
  driftColor,
  drifterRadiusPx,
  lineStyle,
  MAX_START_DOTS,
  rimColor,
  rimWidthPx,
  withAlpha,
} from "./drifter-style"
import type { LandPanel } from "./land/land-overlay"
import { reticuleAt, reticuleLayers, ReticuleState } from "./reticule"

/** Cap on simultaneous trails, nearest first, to keep drawing smooth */
const MAX_TRAILS = 200
/**
 * At least this many drifters are followed: zoomed in, the ring round the
 * pointer may hold one or none, and then the nearest ones are taken.
 */
const MIN_TRAILS = 5
/** Forecast frames revealed per second of animation */
const FRAMES_PER_SECOND = 150
/** Cursor must move this far (screen px) before trails restart */
const MOVE_THRESHOLD_PX = 4
/** How often (ms) to report progress to the page while animating */
const REPORT_INTERVAL_MS = 100

export interface PathwaysSelection {
  /** The drifters followed, nearest first; the same array until they change */
  drifterIds: number[]
  /** Number of drifters near the cursor at the start time (after the MAX_TRAILS cap) */
  count: number
  /** Number of drifters inside the ring, before the cap */
  total: number
  /** Search radius around the cursor, in miles */
  radiusMiles: number
  /** Distance to the furthest drifter followed; more than the radius when
   * there were fewer than MIN_TRAILS inside it */
  reachMiles: number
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
  landPanels,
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
  /** Legend, switches, charts: on the land when there is room (see DeckMap) */
  landPanels?: LandPanel[]
}) {
  const index = useMemo(() => buildTrailIndex(tracks), [tracks])
  const endFrame = pathEndFrame(index, startFrame, durationFrames)
  const totalFrames = Math.max(endFrame - startFrame, 0)

  const reportLoaded = useEffectEvent(() => onLoadData?.())
  useEffect(() => {
    if (index.frameCount > 0) reportLoaded()
  }, [index])

  const [origin, setOrigin] = useState<Origin | null>(null)
  // The ring follows the pointer on every move; `origin` (which restarts the
  // trails) only follows once the pointer has moved MOVE_THRESHOLD_PX.
  const [reticule, setReticule] = useState<ReticuleState | null>(null)
  const [progress, setProgress] = useState(0)
  const [isInteracting, setIsInteracting] = useState(false)
  const isInteractingRef = useRef(false)

  // ── which drifters ────────────────────────────────────────────────────────
  const { hits, reachMiles } = useMemo(() => {
    if (!origin || !index.frameCount) return { hits: [], reachMiles: 0 }
    // trailIndex works in Leaflet layer units at PROJECTION_ZOOM
    const { x, y } = projectToLayer(origin.latitude, origin.longitude)
    const metersPerLayerUnit =
      (40075016.686 * Math.cos((origin.latitude * Math.PI) / 180)) /
      (256 * 2 ** PROJECTION_ZOOM)
    const hits = queryDriftersAt(
      index,
      startFrame,
      x,
      y,
      origin.radiusMeters / metersPerLayerUnit,
      Infinity,
      MIN_TRAILS
    )
    const reach = hits[Math.min(hits.length, MAX_TRAILS) - 1]?.distance ?? 0
    return { hits, reachMiles: (reach * metersPerLayerUnit) / 1609.344 }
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
            drifterIds: hitIds,
            count: trails.length,
            total: totalHits,
            radiusMiles: origin.radiusMeters / 1609.344,
            reachMiles,
            elapsedFrames,
            isComplete,
          }
        : null
    )
  }, [
    origin,
    hitIds,
    trails.length,
    totalHits,
    reachMiles,
    elapsedFrames,
    isComplete,
    onSelectionChange,
  ])

  // ── pointer input ─────────────────────────────────────────────────────────
  const pickAt = (
    viewport: Viewport,
    x: number,
    y: number,
    restart: boolean
  ) => {
    const next = pathwaysOriginAt(viewport, x, y)
    // setReticule(next)
    if (next && restart) setOrigin(next)
  }

  const onHover = (info: PickingInfo) => {
    if (isInteractingRef.current || !info.viewport || info.x < 0) return
    const moved =
      !origin ||
      Math.hypot(info.x - origin.x, info.y - origin.y) >= MOVE_THRESHOLD_PX
    pickAt(info.viewport, info.x, info.y, moved)
  }

  // Tap support for touch devices, where there is no hover: the ring and the
  // selection stay where they were tapped until the next tap
  const onClick = (info: PickingInfo) => {
    if (info.viewport && info.x >= 0)
      pickAt(info.viewport, info.x, info.y, true)
  }

  // ── layers ────────────────────────────────────────────────────────────────
  // The drifters at the tips of the paths
  const heads = useMemo(
    () =>
      Float32Array.from(
        trails.flatMap(({ path }) => {
          const i = Math.min(elapsedFrames * 2, path.length - 2)
          return [path[i], path[i + 1]]
        })
      ),
    [trails, elapsedFrames]
  )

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
      landPanels={landPanels}
      layers={({ viewState }) => {
        const line = lineStyle(trails.length)
        const radius = drifterRadiusPx(
          metersPerPixel(viewState.zoom, viewState.latitude)
        )
        const headColor = withAlpha(
          driftColor(totalFrames ? progress / totalFrames : 0),
          1
        )
        const shared = {
          parameters: SEA_LEVEL_OVERLAY,
          data: trails,
          positionFormat: "XY" as const,
          getPath: (d: Trail) => d.path as unknown as number[],
          getTimestamps: (d: Trail) => d.timestamps as unknown as number[],
          widthUnits: "pixels" as const,
          capRounded: true,
          jointRounded: true,
          currentTime: progress,
        }
        return [
          driftPathLayer<Trail>({
            ...shared,
            id: "pathways",
            getColor: withAlpha(DRIFT_RAMP[0], line.alpha),
            getWidth: line.width,
            duration: totalFrames,
          }),
          trails.length <= MAX_START_DOTS &&
            new ScatterplotLayer<Trail>({
              id: "pathway-starts",
              parameters: SEA_LEVEL_OVERLAY,
              data: trails,
              getPosition: (d) => [d.path[0], d.path[1]],
              getRadius: line.width,
              radiusUnits: "pixels",
              getFillColor: withAlpha(DRIFT_RAMP[0], 1),
            }),
          new ScatterplotLayer({
            id: "pathway-heads",
            parameters: SEA_LEVEL_OVERLAY,
            data: {
              length: trails.length,
              attributes: { getPosition: { value: heads, size: 2 } },
            },
            // As wide as the path at least, so its end is always a dot
            getRadius: Math.max(radius, line.width) * 1.15,
            radiusUnits: "pixels",
            getFillColor: headColor,
            stroked: true,
            getLineColor: rimColor(headColor),
            getLineWidth: rimWidthPx(radius),
            lineWidthUnits: "pixels",
          }),
        ]
      }}
      // Above the data, and over land too: it shows the area the paths
      // were picked from
      overlayLayers={({ isDark }) =>
        reticuleLayers(isInteracting ? null : reticule, isDark)
      }
    />
  )
}
