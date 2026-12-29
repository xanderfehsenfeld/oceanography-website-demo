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

import { useUnitSystem } from "@/components/settings/unit-system"
import {
  buildTrailIndex,
  pathEndFrame,
  PROJECTION_ZOOM,
  projectToLayer,
  queryDriftersAt,
} from "@/app/interactive/drifters/_pathways/trailIndex"
import { reachableByWater } from "@/app/interactive/drifters/_pathways/waterReach"
import { positionIndex, TrackBuffer } from "@/app/interactive/fetchData"
import { loadLandMask, type LandMask } from "@/app/interactive/landMask"

import { pathwaysRadiusPx } from "../map-utils"
import { metersPerPixel } from "./ants-layer"
import DeckMap, {
  SEA_LEVEL_OVERLAY,
  toSiteZoom,
  type MapCamera,
  type MapFocus,
} from "./deck-map"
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
import { ExplorerWindMark, type MapWind } from "./wind-mark"

/** Cap on simultaneous trails, nearest first, to keep drawing smooth */
const MAX_TRAILS = 200
/**
 * At least this many drifters are followed: zoomed in, the ring round the
 * pointer may hold one or none, and then the nearest ones are taken.
 */
const MIN_TRAILS = 5
/**
 * When the ring and the nearest few hold too few drifters joined by water,
 * this many of the nearest are looked through for them.
 */
const NEAREST_LOOKED_AT = 60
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
  /** Search radius around the cursor, in km */
  radiusKm: number
  /** Distance to the furthest drifter followed; more than the radius when
   * there were fewer than MIN_TRAILS inside it */
  reachKm: number
  /** How far the animation has progressed from the start time, in frames */
  elapsedFrames: number
  /** True once every path has reached its full drift duration */
  isComplete: boolean
  /** Held where the reader clicked, not following the pointer */
  isLocked: boolean
  /** Only drifters joined to the spot by water (false: no land mask) */
  isByWater: boolean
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
 * near the cursor at `startFrame` and in water joined to it (not across a
 * peninsula), then animates their paths forward for `durationFrames`. Moving
 * the cursor, or changing the start time or duration, clears the paths and
 * starts again. A click holds the spot until the next click; on a touch
 * screen each tap picks a spot and holds it.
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
  wind,
  focus,
  onCamera,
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
  /** The wind, drawn at the mooring it is for */
  wind?: MapWind | null
  /** What to fly to when its `key` changes (see DeckMap) */
  focus?: MapFocus | null
  /** Where the map is after each move, zoom in the site's scale */
  onCamera?: (camera: MapCamera) => void
}) {
  const system = useUnitSystem()
  const index = useMemo(() => buildTrailIndex(tracks), [tracks])
  const endFrame = pathEndFrame(index, startFrame, durationFrames)
  const totalFrames = Math.max(endFrame - startFrame, 0)

  const reportLoaded = useEffectEvent(() => onLoadData?.())
  useEffect(() => {
    if (index.frameCount > 0) reportLoaded()
  }, [index])

  const [origin, setOrigin] = useState<Origin | null>(null)
  const [isLocked, setIsLocked] = useState(false)
  // Without it (still loading, or failed) drifters are taken from all round
  const [landMask, setLandMask] = useState<LandMask | null>(null)
  useEffect(() => {
    let current = true
    loadLandMask().then((mask) => current && setLandMask(mask))
    return () => {
      current = false
    }
  }, [])
  // The ring follows the pointer on every move; `origin` (which restarts the
  // trails) only follows once the pointer has moved MOVE_THRESHOLD_PX.
  const [reticule, setReticule] = useState<ReticuleState | null>(null)
  const [progress, setProgress] = useState(0)
  const [isInteracting, setIsInteracting] = useState(false)
  const isInteractingRef = useRef(false)

  // A spot is held among the drifters of one forecast
  const [heldIn, setHeldIn] = useState(tracks)
  if (heldIn !== tracks) {
    setHeldIn(tracks)
    setOrigin(null)
    setIsLocked(false)
    setReticule(null)
  }

  // ── which drifters ────────────────────────────────────────────────────────
  const { hits, reachKm, isByWater } = useMemo(() => {
    if (!origin || !index.frameCount)
      return { hits: [], reachKm: 0, isByWater: false }
    // trailIndex works in Leaflet layer units at PROJECTION_ZOOM
    const { x, y } = projectToLayer(origin.latitude, origin.longitude)
    const metersPerLayerUnit =
      (40075016.686 * Math.cos((origin.latitude * Math.PI) / 180)) /
      (256 * 2 ** PROJECTION_ZOOM)
    const radius = origin.radiusMeters / metersPerLayerUnit
    // Only those the pointer reaches by water, within the ring or out to the
    // furthest drifter looked at. The trail index's units at PROJECTION_ZOOM
    // are the land mask's cells.
    const byWater = (candidates: { id: number; distance: number }[]) => {
      const joined =
        landMask &&
        reachableByWater(
          landMask,
          x,
          y,
          Math.max(radius, candidates[candidates.length - 1]?.distance ?? 0),
          candidates.map(({ id }) => {
            const i = id * index.frameCount + startFrame
            return { id, x: index.xs[i], y: index.ys[i] }
          })
        )
      return joined && candidates.filter(({ id }) => joined.has(id))
    }
    const nearby = queryDriftersAt(
      index,
      startFrame,
      x,
      y,
      radius,
      Infinity,
      MIN_TRAILS
    )
    let hits = byWater(nearby)
    // Too few on this side: the nearest that are, from further off
    if (hits && hits.length < MIN_TRAILS) {
      const wider = queryDriftersAt(
        index,
        startFrame,
        x,
        y,
        0,
        Infinity,
        NEAREST_LOOKED_AT
      )
      hits = (byWater(wider) ?? []).slice(0, Math.max(MIN_TRAILS, hits.length))
    }
    const isByWater = hits !== null
    hits ??= nearby
    const reach = hits[Math.min(hits.length, MAX_TRAILS) - 1]?.distance ?? 0
    return {
      hits,
      reachKm: (reach * metersPerLayerUnit) / 1000,
      isByWater,
    }
  }, [origin, index, startFrame, landMask])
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
            radiusKm: origin.radiusMeters / 1000,
            reachKm,
            elapsedFrames,
            isComplete,
            isLocked,
            isByWater,
          }
        : null
    )
  }, [
    isLocked,
    isByWater,
    origin,
    hitIds,
    trails.length,
    totalHits,
    reachKm,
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
    if (isLocked) return
    if (isInteractingRef.current || !info.viewport || info.x < 0) return
    const moved =
      !origin ||
      Math.hypot(info.x - origin.x, info.y - origin.y) >= MOVE_THRESHOLD_PX
    pickAt(info.viewport, info.x, info.y, moved)
  }

  // A click holds the drifters where it was made, and the next click lets
  // them follow the pointer again. A tap, with no hover after it, picks a
  // spot and holds it, so on a touch screen each tap moves the selection.
  const onClick = (
    info: PickingInfo,
    event?: { srcEvent?: { pointerType?: string } }
  ) => {
    if (!info.viewport || info.x < 0) return
    const isTouch = event?.srcEvent?.pointerType === "touch"
    pickAt(info.viewport, info.x, info.y, true)
    setIsLocked(isTouch || !isLocked)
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
      focus={focus}
      // The areas of one page: its map does not go back to the first
      staysPut={focus !== undefined}
      onViewStateChange={(vs) =>
        onCamera?.({
          lat: vs.latitude,
          lng: vs.longitude,
          zoom: toSiteZoom(vs.zoom),
        })
      }
      onHover={onHover}
      onClick={onClick}
      onPointerLeave={() => {
        if (isLocked) return
        setOrigin(null)
        setReticule(null)
      }}
      onInteractingChange={(interacting) => {
        isInteractingRef.current = interacting
        setIsInteracting(interacting)
      }}
      controls={controls}
      landPanels={landPanels}
      overlay={({ viewport }) => (
        <ExplorerWindMark viewport={viewport} at={wind} />
      )}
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
        reticuleLayers(isInteracting ? null : reticule, isDark, system)
      }
    />
  )
}
