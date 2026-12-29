"use client"

import { ReactNode, useEffect, useEffectEvent, useMemo, useState } from "react"
import { PickingInfo } from "@deck.gl/core"
import { TripsLayer } from "@deck.gl/geo-layers"
import { PathLayer, ScatterplotLayer } from "@deck.gl/layers"

import { shownUnit } from "@/lib/units"
import { useWaterRegions, waterName } from "@/components/map/water-name"
import { useUnitSystem } from "@/components/settings/unit-system"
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
  DEFAULT_3D_PITCH,
  toSiteZoom,
  type MapCamera,
  type MapFocus,
} from "./deck-map"
import { TAIL_PROPS, tailData } from "./drifter-layers"
import {
  drifterColors,
  drifterRadiusPx,
  lineStyle,
  MAX_START_DOTS,
  rimColor,
  rimWidthPx,
  withAlpha,
  type RGBA,
} from "./drifter-style"
import type { LandPanel } from "./land/land-overlay"
import {
  pointsInReticule,
  reticuleAt,
  reticuleLayers,
  ReticuleState,
} from "./reticule"
import { useAnimationSeconds } from "./use-animation-seconds"
import { ExplorerWindMark, type MapWind } from "./wind-mark"

/** The drifters that are not selected step back when some are */
const CM_PER_MILE = 160_934.4
const UNSELECTED_ALPHA = 0.4
/** A drifter that is selected or pointed at is this much larger */
const ACTIVE_SCALE = 1.8
/** …and never smaller than this, px: the dot at the head of its line */
const ACTIVE_MIN_RADIUS_PX = 4.5

/** Animated dashes show when paused and zoomed in past this (site zoom). */
const ANTS_MIN_ZOOM = 11
const ANTS_SPEED_PX_PER_S = 12

/** Every drifter's track at once: thin, and thinner still zoomed out */
const backgroundWidthPx = (zoom: number) =>
  Math.min(1.25, Math.max(0.5, 2.2 * Math.pow(2, zoom - 11)))

interface Track {
  id: number
  path: Float32Array
  distances: Float32Array
  /** The frame at each of its points: 0, 1, 2, … */
  times: Float32Array
}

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

    const times = Float32Array.from({ length: frameCount }, (_, f) => f)
    const track = (id: number): Track => ({
      id,
      path: tracks.subarray(id * frameCount * 2, (id + 1) * frameCount * 2),
      distances: distances.subarray(id * frameCount, (id + 1) * frameCount),
      times,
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
  /** The wind, drawn at the mooring it is for */
  wind?: MapWind | null
  /** What to fly to when its `key` changes (see DeckMap) */
  focus?: MapFocus | null
  /** Where the map is after each move, zoom in the site's scale */
  onCamera?: (camera: MapCamera) => void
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
  wind,
  focus,
  onCamera,
}: DrifterMapProps) {
  const system = useUnitSystem()
  const buffers = useDrifterBuffers(tracks)
  const { frames, frameCount, drifterCount } = buffers
  const safeFrame = Math.min(Math.max(frame, 0), Math.max(frameCount - 1, 0))
  const positions = frames[safeFrame]
  const tails = useMemo(() => tailData(tracks, safeFrame), [tracks, safeFrame])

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
  // The ring is labelled with the name of the water it is on
  const waterRegions = useWaterRegions()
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

  const onHover = (info: PickingInfo) => {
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
  }

  // During playback a drifter moves out from under a still pointer. Drop the
  // hover then (cursor and tooltip would be stale), but don't pick up the
  // next drifter to pass by: that would flicker without the pointer moving.
  const onHoverRefresh = (info: PickingInfo) => {
    setHovered((current) =>
      current && info.layer?.id === "drifters" && info.index === current.id
        ? current
        : null
    )
  }

  const onClick = (info: PickingInfo) => {
    if (info.layer?.id === "drifters" && info.index >= 0) {
      // Clicking a drifter selects just that drifter
      setSelected(new Set([info.index]))
      return
    }
    // Clicking the map selects every drifter inside the reticule; where
    // there are none (or off the map's water) it clears the selection
    const r =
      positions && info.viewport
        ? reticuleAt(info.viewport, info.x, info.y)
        : null
    setReticule(r)
    const inside = r && positions ? pointsInReticule(r, positions) : []
    setSelected(new Set(inside))
  }

  // Escape clears the selection too
  useEffect(() => {
    if (!selected.size) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented)
        setSelected(new Set())
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [selected])

  const onInteractingChange = (interacting: boolean) => {
    setIsInteracting(interacting)
    if (interacting) setReticule(null)
  }

  // ── marching ants ─────────────────────────────────────────────────────────
  const antsActive = !isPlaying && currentZoom > ANTS_MIN_ZOOM
  const seconds = useAnimationSeconds(antsActive)

  // ── tooltip ───────────────────────────────────────────────────────────────
  const hoveredSpeed = useMemo(() => {
    if (!hovered || !timeDeltaMS || frameCount < 2) return undefined
    const prev = frames[Math.max(safeFrame - 1, 0)]
    const cur = frames[safeFrame]
    const i = hovered.id
    const miles = getDistanceInMiles(
      [prev[i * 2 + 1], prev[i * 2]],
      [cur[i * 2 + 1], cur[i * 2]]
    )
    // cm/s
    return (miles * CM_PER_MILE) / (timeDeltaMS / 1000)
  }, [hovered, frames, safeFrame, timeDeltaMS, frameCount])

  // ── layer data (memoized: rebuilding tracks every frame would be costly) ──
  const hoveredId = hovered?.id
  // Tracks to highlight: hovered (faint) + selected (solid)
  const highlighted = [
    ...new Set(hoveredId === undefined ? selected : [...selected, hoveredId]),
  ].map(buffers.track)

  const backgroundData = {
    length: drifterCount,
    startIndices: buffers.startIndices,
    attributes: {
      getPath: { value: buffers.tracks, size: 2 },
      getTimestamps: { value: buffers.distances, size: 1 },
    },
  }

  // ── layers ────────────────────────────────────────────────────────────────
  const layers = ({ isDark, viewState }: DeckMapRenderContext) => {
    if (!drifterCount || !positions) return []

    const mpp = metersPerPixel(viewState.zoom, viewState.latitude)
    const antsPeriodPx = ANTS_DASH_PX + ANTS_GAP_PX
    const antsOffsetM = ((ANTS_SPEED_PX_PER_S * seconds) % antsPeriodPx) * mpp
    const antsPeriodM = antsPeriodPx * mpp

    const colors = drifterColors(isDark)
    const line = lineStyle(highlighted.length)
    // A track that is only pointed at is fainter than the selected ones
    const strength = (id: number) => (selected.has(id) ? 1 : 0.6)
    const lineTriggers = [selected, isDark, highlighted.length]
    const backgroundTrackColor = withAlpha(colors.drifter, 0.18)
    const backgroundWidth = backgroundWidthPx(toSiteZoom(viewState.zoom))

    const radius = drifterRadiusPx(mpp)
    const activeRadius = Math.max(ACTIVE_MIN_RADIUS_PX, radius * ACTIVE_SCALE)
    const isActive = (index: number) =>
      selected.has(index) || hovered?.id === index
    const restAlpha = selected.size ? UNSELECTED_ALPHA : 1
    // With a selection the others lose their bright heads and go back to the
    // blue of their tails, so the selected ones are the only bright points
    const restColor = selected.size ? colors.drifter : colors.head
    const drifterColor = (index: number): RGBA =>
      isActive(index)
        ? withAlpha(colors.active, 1)
        : withAlpha(restColor, restAlpha)
    // An edge in the tail's blue keeps drifters that touch apart
    const drifterRim = (index: number): RGBA =>
      isActive(index)
        ? rimColor(withAlpha(colors.active, 1))
        : rimColor(withAlpha(colors.drifter, restAlpha))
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
              getWidth: backgroundWidth,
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
              getWidth: backgroundWidth,
              widthUnits: "pixels",
            })),

      // Where every drifter has just been: which way it goes, and how fast
      new TripsLayer({
        id: "drifter-tails",
        parameters: SEA_LEVEL_OVERLAY,
        data: tails,
        _pathType: "open",
        positionFormat: "XY",
        getColor: withAlpha(colors.drifter, 0.75 * restAlpha),
        getWidth: Math.max(1.2, radius * 0.8),
        widthUnits: "pixels",
        capRounded: true,
        jointRounded: true,
        ...TAIL_PROPS,
      } as never),

      // The highlighted tracks: dashes for the way still to go and a solid
      // line for the way travelled up to now
      antsLayer<Track>({
        id: "highlighted-tracks-ahead",
        parameters: SEA_LEVEL_OVERLAY,
        data: highlighted,
        positionFormat: "XY",
        getPath: (d) => d.path as unknown as number[],
        getTimestamps: (d) => d.distances,
        getColor: (d) =>
          withAlpha(colors.active, 0.7 * line.alpha * strength(d.id)),
        getWidth: line.width * 0.6,
        widthUnits: "pixels",
        dashOffset: antsOffsetM,
        dashPeriod: antsPeriodM,
        updateTriggers: { getColor: lineTriggers },
      }),
      new TripsLayer<Track>({
        id: "highlighted-tracks",
        parameters: SEA_LEVEL_OVERLAY,
        data: highlighted,
        positionFormat: "XY",
        getPath: (d) => d.path as unknown as number[],
        getTimestamps: (d) => d.times as unknown as number[],
        getColor: (d) => withAlpha(colors.active, line.alpha * strength(d.id)),
        getWidth: line.width,
        widthUnits: "pixels",
        capRounded: true,
        jointRounded: true,
        fadeTrail: false,
        currentTime: safeFrame,
        updateTriggers: { getColor: lineTriggers },
      }),
      // A dot where each highlighted track starts
      new ScatterplotLayer<Track>({
        id: "track-starts",
        parameters: SEA_LEVEL_OVERLAY,
        data: highlighted.length > MAX_START_DOTS ? [] : highlighted,
        getPosition: (d) => [d.path[0], d.path[1]],
        getRadius: line.width,
        radiusUnits: "pixels",
        getFillColor: (d) => withAlpha(colors.active, strength(d.id)),
        updateTriggers: { getFillColor: lineTriggers },
      }),

      new ScatterplotLayer({
        id: "drifters",
        parameters: SEA_LEVEL_OVERLAY,
        data: {
          length: drifterCount,
          attributes: { getPosition: { value: positions, size: 2 } },
        },
        radiusUnits: "pixels",
        radiusScale: radius,
        getRadius: (_: unknown, { index }: { index: number }) =>
          isActive(index) ? activeRadius / radius : 1,
        getFillColor: (_: unknown, { index }: { index: number }) =>
          drifterColor(index),
        stroked: true,
        getLineColor: (_: unknown, { index }: { index: number }) =>
          drifterRim(index),
        getLineWidth: rimWidthPx(radius),
        lineWidthUnits: "pixels",
        pickable: true,
        updateTriggers: {
          getFillColor: colorTriggers,
          getLineColor: colorTriggers,
          getRadius: colorTriggers,
        },
      }),
      // The active ones once more, so that no other drifter covers them
      new ScatterplotLayer<Track>({
        id: "active-drifters",
        parameters: SEA_LEVEL_OVERLAY,
        data: highlighted,
        getPosition: (d) => [d.path[safeFrame * 2], d.path[safeFrame * 2 + 1]],
        radiusUnits: "pixels",
        getRadius: activeRadius,
        getFillColor: withAlpha(colors.active, 1),
        stroked: true,
        getLineColor: rimColor(withAlpha(colors.active, 1)),
        getLineWidth: rimWidthPx(radius),
        lineWidthUnits: "pixels",
        updateTriggers: { getPosition: safeFrame },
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
        reticuleLayers(
          isInteracting ? null : reticule,
          isDark,
          system,
          // The basin is on the map already
          reticule &&
            waterName(waterRegions, reticule.latitude, reticule.longitude, {
              withBasin: false,
            })
        )
      }
      onHover={onHover}
      onClick={onClick}
      onInteractingChange={onInteractingChange}
      // Tilted, as the map opens
      focus={focus && { pitch: DEFAULT_3D_PITCH, ...focus }}
      // The areas of one page: its map does not go back to the first
      staysPut={focus !== undefined}
      onViewStateChange={(vs) => {
        const zoom = toSiteZoom(vs.zoom)
        setCurrentZoom(zoom)
        onCamera?.({ lat: vs.latitude, lng: vs.longitude, zoom })
      }}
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
      overlay={({ viewport }) => (
        <>
          <ExplorerWindMark viewport={viewport} at={wind} />
          {hovered && (
            <Tooltip x={hovered.x} y={hovered.y}>
              {/* Where the drifter is now: positions are lng, lat */}
              {positions &&
                (() => {
                  const name = waterName(
                    waterRegions,
                    positions[hovered.id * 2 + 1],
                    positions[hovered.id * 2]
                  )
                  return name && <p className="font-medium">{name}</p>
                })()}
              <p>
                id: {hovered.id} , speed:{" "}
                {hoveredSpeed === undefined
                  ? "unknown"
                  : shownUnit("cm/s", system).text(hoveredSpeed, 0)}
                , frame: {safeFrame}/{frameCount}
              </p>
            </Tooltip>
          )}
        </>
      )}
    />
  )
}

export default DrifterMap
