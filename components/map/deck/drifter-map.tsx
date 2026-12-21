"use client"

import {
  ReactNode,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useState,
} from "react"
import { PickingInfo } from "@deck.gl/core"
import { PathLayer, ScatterplotLayer } from "@deck.gl/layers"

import { EMPTY_TRACKS, TrackBuffer } from "@/app/interactive/fetchData"

import { Tooltip } from "../../ui/tooltip"
import { getDistanceInMiles } from "../map-utils"
import {
  ANTS_DASH_PX,
  ANTS_GAP_PX,
  antsLayer,
  cumulativeMeters,
  metersPerPixel,
} from "./ants-layer"
import DeckMap, {
  DeckMapRenderContext,
  SEA_LEVEL_OVERLAY,
  toSiteZoom,
} from "./deck-map"
import type { LandPanel } from "./land/land-overlay"
import {
  pointsInReticule,
  reticuleAt,
  reticuleLayers,
  ReticuleState,
} from "./reticule"
import { useAnimationSeconds } from "./use-animation-seconds"

type RGBA = [number, number, number, number]

// ─── styling (matches the PIXI sprites) ──────────────────────────────────────
const DRIFTER_LIGHT: RGBA = [0, 0, 255, 255] // blue
const DRIFTER_DARK: RGBA = [135, 206, 250, 255] // lightskyblue
const DRIFTER_ACTIVE: RGBA = [255, 165, 0, 255] // orange
const DRIFTER_ALPHA = 0.3 * 255

const TRACK_LIGHT: RGBA = [0, 100, 0, 255] // darkgreen
const TRACK_DARK: RGBA = [0, 255, 0, 255] // lime
const BACKGROUND_TRACK_LIGHT: RGBA = [128, 0, 128, 77] // purple @ 0.3
const BACKGROUND_TRACK_DARK: RGBA = [255, 0, 255, 77] // magenta @ 0.3

/**
 * Drifter radius. The PIXI sprites were a fixed world size when zoomed out
 * and capped at 7.5px when zoomed in (zoom >= 10); this reproduces that.
 */
const DRIFTER_RADIUS_M = 767
const DRIFTER_MAX_RADIUS_PX = 7.5

/** Animated dashes show when paused and zoomed in past this (site zoom). */
const ANTS_MIN_ZOOM = 11
const ANTS_SPEED_PX_PER_S = 12

/** Line width in px: 2px when zoomed in, thinning out below site zoom 10. */
const trackWidthPx = (zoom: number) =>
  zoom > 10 ? 2 : Math.max(0.5, 3 * Math.pow(2, zoom - 11))

const withAlpha = ([r, g, b]: RGBA, a: number): RGBA => [r, g, b, a]

interface Track { id: number; path: Float32Array; distances: Float32Array }

/**
 * Lay the drifter-major tracks out frame by frame as well, once, so playback
 * only swaps which frame's buffer the GPU reads instead of rebuilding objects.
 */
function useDrifterBuffers(trackBuffer: TrackBuffer) {
  return useMemo(() => {
    const { frameCount, drifterCount } = trackBuffer
    // drifter-major: one drifter's full track
    const tracks = trackBuffer.positions

    // frame-major: positions of every drifter at one frame
    const frames: Float32Array[] = []
    for (let f = 0; f < frameCount; f++) {
      const frame = new Float32Array(drifterCount * 2)
      for (let i = 0; i < drifterCount; i++) {
        const t = (i * frameCount + f) * 2
        frame[i * 2] = tracks[t]
        frame[i * 2 + 1] = tracks[t + 1]
      }
      frames.push(frame)
    }

    const distances = new Float32Array(drifterCount * frameCount)
    const startIndices: number[] = []
    for (let i = 0; i < drifterCount; i++) {
      startIndices.push(i * frameCount)
      distances.set(
        cumulativeMeters(
          tracks.subarray(i * frameCount * 2, (i + 1) * frameCount * 2)
        ),
        i * frameCount
      )
    }

    const track = (id: number): Track => ({
      id,
      path: tracks.subarray(id * frameCount * 2, (id + 1) * frameCount * 2),
      distances: distances.subarray(id * frameCount, (id + 1) * frameCount),
    })

    return {
      frameCount,
      drifterCount,
      frames,
      tracks,
      distances,
      startIndices,
      track,
    }
  }, [trackBuffer])
}

export interface DrifterMapProps {
  initialLat: number
  initialLong: number
  zoom: number
  /** Every drifter's position at every frame. */
  tracks?: TrackBuffer
  /** The frame (time step) to show. */
  frame?: number
  /** Real time between frames, used for the speed in the tooltip. */
  timeDeltaMS?: number
  /** Show every drifter's track in the background. */
  showAllLines?: boolean
  isPlaying?: boolean
  onLoadData?: () => void
  controls?: ReactNode
  /** See DeckMap: min-h and max-h classes for the map */
  heightClassName?: string
  /** Legend, switches, charts: on the land when there is room (see DeckMap) */
  landPanels?: LandPanel[]
}

function DrifterMap({
  initialLat,
  initialLong,
  zoom,
  tracks = EMPTY_TRACKS,
  frame = 0,
  timeDeltaMS = 0,
  showAllLines = false,
  isPlaying = false,
  onLoadData,
  controls,
  heightClassName,
  landPanels,
}: DrifterMapProps) {
  const buffers = useDrifterBuffers(tracks)
  const { frames, frameCount, drifterCount } = buffers
  const safeFrame = Math.min(Math.max(frame, 0), Math.max(frameCount - 1, 0))
  const positions = frames[safeFrame]

  const reportLoaded = useEffectEvent(() => onLoadData?.())
  useEffect(() => {
    if (drifterCount > 0) reportLoaded()
  }, [drifterCount])

  // ── interaction state ─────────────────────────────────────────────────────
  const [hovered, setHovered] = useState<{
    id: number
    x: number
    y: number
  } | null>(null)
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set())
  const [reticule, setReticule] = useState<ReticuleState | null>(null)
  const [isInteracting, setIsInteracting] = useState(false)
  /** Current zoom in the site's (Leaflet) scale */
  const [currentZoom, setCurrentZoom] = useState(zoom)

  // Clear selection when the dataset changes
  const [selectedIn, setSelectedIn] = useState(tracks)
  if (selectedIn !== tracks) {
    setSelectedIn(tracks)
    setSelected(new Set())
    setHovered(null)
  }

  const onHover = useCallback((info: PickingInfo) => {
    if (info.layer?.id === "drifters" && info.index >= 0) {
      setHovered({ id: info.index, x: info.x, y: info.y })
    } else {
      setHovered(null)
    }
    if (info.coordinate && info.x >= 0) {
      setReticule(reticuleAt(info.viewport!, info.x, info.y))
    } else {
      setReticule(null)
    }
  }, [])

  // During playback a drifter moves out from under a still pointer. Drop the
  // hover then (cursor and tooltip would be stale), but don't pick up the
  // next drifter to pass by: that would flicker without the pointer moving.
  const onHoverRefresh = useCallback((info: PickingInfo) => {
    setHovered((current) =>
      current && info.layer?.id === "drifters" && info.index === current.id
        ? current
        : null
    )
  }, [])

  const onClick = useCallback(
    (info: PickingInfo) => {
      if (info.layer?.id === "drifters" && info.index >= 0) {
        // Clicking a drifter selects just that drifter
        setSelected(new Set([info.index]))
        return
      }
      if (!positions || !info.viewport) return
      // Clicking the map selects every drifter inside the reticule
      const r = reticuleAt(info.viewport, info.x, info.y)
      setReticule(r)
      if (!r) return
      const inside = pointsInReticule(r, positions)
      if (inside.length) setSelected(new Set(inside))
    },
    [positions]
  )

  const onInteractingChange = useCallback((interacting: boolean) => {
    setIsInteracting(interacting)
    if (interacting) setReticule(null)
  }, [])

  // ── marching ants ─────────────────────────────────────────────────────────
  const antsActive = !isPlaying && currentZoom > ANTS_MIN_ZOOM
  const seconds = useAnimationSeconds(antsActive)

  // ── tooltip ───────────────────────────────────────────────────────────────
  const hoveredSpeedMph = useMemo(() => {
    if (!hovered || !timeDeltaMS || frameCount < 2) return undefined
    const prev = frames[Math.max(safeFrame - 1, 0)]
    const cur = frames[safeFrame]
    const i = hovered.id
    const miles = getDistanceInMiles(
      [prev[i * 2 + 1], prev[i * 2]],
      [cur[i * 2 + 1], cur[i * 2]]
    )
    return (miles / (timeDeltaMS / 3_600_000)).toFixed(2)
  }, [hovered, frames, safeFrame, timeDeltaMS, frameCount])

  // ── layer data (memoized: rebuilding tracks every frame would be costly) ──
  const hoveredId = hovered?.id
  // Tracks to highlight: hovered (faint) + selected (solid)
  const highlighted = useMemo(() => {
    const ids = new Set(selected)
    if (hoveredId !== undefined) ids.add(hoveredId)
    return [...ids].map(buffers.track)
  }, [selected, hoveredId, buffers])

  const backgroundData = useMemo(
    () => ({
      length: drifterCount,
      startIndices: buffers.startIndices,
      attributes: {
        getPath: { value: buffers.tracks, size: 2 },
        getTimestamps: { value: buffers.distances, size: 1 },
      },
    }),
    [buffers, drifterCount]
  )

  // ── layers ────────────────────────────────────────────────────────────────
  const layers = ({ isDark, viewState }: DeckMapRenderContext) => {
    if (!drifterCount || !positions) return []

    const width = trackWidthPx(toSiteZoom(viewState.zoom))
    const mpp = metersPerPixel(viewState.zoom, viewState.latitude)
    const antsPeriodPx = ANTS_DASH_PX + ANTS_GAP_PX
    const antsOffsetM =
      ((ANTS_SPEED_PX_PER_S * seconds) % antsPeriodPx) * mpp
    const antsPeriodM = antsPeriodPx * mpp

    const trackAlpha = (id: number) =>
      selected.has(id) ? 255 : 0.3 * 255
    const trackColor = isDark ? TRACK_DARK : TRACK_LIGHT
    const highlightedTrackColor = (d: Track) =>
      withAlpha(trackColor, trackAlpha(d.id))
    const backgroundTrackColor = isDark
      ? BACKGROUND_TRACK_DARK
      : BACKGROUND_TRACK_LIGHT

    const drifterColor = (index: number): RGBA => {
      if (selected.has(index)) return DRIFTER_ACTIVE
      if (hovered?.id === index) return withAlpha(DRIFTER_ACTIVE, DRIFTER_ALPHA)
      return withAlpha(isDark ? DRIFTER_DARK : DRIFTER_LIGHT, DRIFTER_ALPHA)
    }
    const colorTriggers = [selected, hovered?.id, isDark]

    return [
      // Tracks are solid lines, or, when paused and zoomed in, "marching
      // ants": dashes in the track's own colour with transparent gaps.
      showAllLines &&
        (antsActive
          ? antsLayer({
              id: "background-tracks-ants",
              parameters: SEA_LEVEL_OVERLAY,
              data: backgroundData,
              _pathType: "open",
              positionFormat: "XY",
              getColor: backgroundTrackColor,
              getWidth: width,
              widthUnits: "pixels",
              dashOffset: antsOffsetM,
              dashPeriod: antsPeriodM,
            })
          : new PathLayer({
              id: "background-tracks",
              parameters: SEA_LEVEL_OVERLAY,
              data: backgroundData,
              _pathType: "open",
              positionFormat: "XY",
              getColor: backgroundTrackColor,
              getWidth: width,
              widthUnits: "pixels",
            })),

      antsActive
        ? antsLayer<Track>({
            id: "highlighted-tracks-ants",
            parameters: SEA_LEVEL_OVERLAY,
            data: highlighted,
            positionFormat: "XY",
            getPath: (d) => d.path as unknown as number[],
            getTimestamps: (d) => d.distances,
            getColor: highlightedTrackColor,
            getWidth: width,
            widthUnits: "pixels",
            dashOffset: antsOffsetM,
            dashPeriod: antsPeriodM,
            updateTriggers: { getColor: [selected, isDark] },
          })
        : new PathLayer<Track>({
            id: "highlighted-tracks",
            parameters: SEA_LEVEL_OVERLAY,
            data: highlighted,
            positionFormat: "XY",
            getPath: (d) => d.path as unknown as number[],
            getColor: highlightedTrackColor,
            getWidth: width,
            widthUnits: "pixels",
            updateTriggers: { getColor: [selected, isDark] },
          }),
      // Ring marking where each highlighted track starts
      new ScatterplotLayer<Track>({
        id: "track-starts",
        parameters: SEA_LEVEL_OVERLAY,
        data: highlighted,
        getPosition: (d) => [d.path[0], d.path[1]],
        getRadius: width * 2,
        radiusUnits: "pixels",
        filled: false,
        stroked: true,
        getLineColor: highlightedTrackColor,
        getLineWidth: width,
        lineWidthUnits: "pixels",
        updateTriggers: { getLineColor: [selected, isDark] },
      }),

      new ScatterplotLayer({
        id: "drifters",
        parameters: SEA_LEVEL_OVERLAY,
        data: {
          length: drifterCount,
          attributes: { getPosition: { value: positions, size: 2 } },
        },
        getRadius: DRIFTER_RADIUS_M,
        radiusUnits: "meters",
        radiusMaxPixels: DRIFTER_MAX_RADIUS_PX,
        radiusMinPixels: 1.5,
        getFillColor: (_: unknown, { index }: { index: number }) =>
          drifterColor(index),
        stroked: true,
        getLineColor: (_: unknown, { index }: { index: number }) => {
          const a = drifterColor(index)[3]
          return [0, 0, 0, a]
        },
        lineWidthUnits: "pixels",
        getLineWidth: 1,
        pickable: true,
        updateTriggers: {
          getFillColor: colorTriggers,
          getLineColor: colorTriggers,
        },
      }),
    ]
  }

  return (
    <DeckMap
      initialLat={initialLat}
      initialLong={initialLong}
      zoom={zoom}
      layers={layers}
      // Map furniture, not data: shown over land too, and above the data
      overlayLayers={({ isDark }) =>
        reticuleLayers(isInteracting ? null : reticule, isDark)
      }
      onHover={onHover}
      onClick={onClick}
      onInteractingChange={onInteractingChange}
      onViewStateChange={(vs) => setCurrentZoom(toSiteZoom(vs.zoom))}
      onPointerLeave={() => {
        setReticule(null)
        setHovered(null)
      }}
      hoverTarget={hovered ? "clickable" : "none"}
      hoverRefreshKey={safeFrame}
      onHoverRefresh={onHoverRefresh}
      controls={controls}
      heightClassName={heightClassName}
      landPanels={landPanels}
      overlay={
        hovered && (
          <Tooltip x={hovered.x} y={hovered.y}>
            <p>
              id: {hovered.id} , speed: {hoveredSpeedMph} mph, frame:{" "}
              {safeFrame}/{frameCount}
            </p>
          </Tooltip>
        )
      }
    />
  )
}

export default DrifterMap
