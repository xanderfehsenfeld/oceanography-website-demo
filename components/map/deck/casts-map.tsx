"use client"

import { ReactNode, useEffect, useEffectEvent, useMemo, useState } from "react"
import type { PickingInfo, Viewport } from "@deck.gl/core"
import { PathStyleExtension } from "@deck.gl/extensions"
import { PathLayer, ScatterplotLayer } from "@deck.gl/layers"

import type { Box } from "@/lib/ocean/types"

import { castColumnLayers } from "./cast-layers"
import DeckMap, { toSiteZoom } from "./deck-map"
import { MapReadout, type MapCamera } from "./field-map"
import { useSeaFloorShown } from "./use-terrain-mode"

/** A place where something was measured */
export interface CastPoint {
  id: string
  lng: number
  lat: number
}

/** Casts drawn alike; later groups are drawn over earlier ones */
export interface CastGroup {
  id: string
  casts: CastPoint[]
  color: [number, number, number, number]
  /** px */
  radius: number
}

const NO_DEPTHS: readonly number[] = []
const withDepths = (
  casts: CastPoint[],
  depthsOf: NonNullable<CastsMapProps["depthsOf"]>
) => casts.map((cast) => ({ ...cast, depths: depthsOf(cast.id) ?? NO_DEPTHS }))

export interface CastsMapProps {
  initialLat: number
  initialLong: number
  /** Initial zoom, in the site's (Leaflet) zoom scale */
  zoom: number
  groups: CastGroup[]
  /**
   * Where a cast's bottles were closed, m, shallowest first: drawn below it
   * while the sea floor is shown. The same function until that changes.
   */
  depthsOf?: (id: string) => readonly number[] | undefined
  /** The cast to ring, wherever it is being pointed at */
  highlight: CastPoint | null
  onHover: (id: string | null) => void
  /** Called with null for a click on nothing */
  onSelect: (id: string | null) => void
  /** Outline of the chosen area */
  area: Box | null
  /** While true, dragging draws an area instead of moving the map */
  drawing: boolean
  /** The drawing is done: with the area, or null if it was given up */
  onDrawn: (area: Box | null) => void
  onCameraChange?: (camera: MapCamera) => void
  /** Beside the highlighted cast */
  readout?: ReactNode
  legend: ReactNode
  controls: ReactNode
  heightClassName?: string
}

const ON_TOP = { depthCompare: "always", depthWriteEnabled: false } as const
const dashed = [new PathStyleExtension({ dash: true })]
/** A drag has to cover this much (px) both ways to be an area */
const MIN_AREA_PX = 6
const LAYER_PREFIX = "casts-"

const boxPath = (b: Box): [number, number][] => [
  [b.west, b.south],
  [b.east, b.south],
  [b.east, b.north],
  [b.west, b.north],
  [b.west, b.south],
]

/** The deck.gl map with casts as dots, and an area drawn by dragging. */
export default function CastsMap({
  initialLat,
  initialLong,
  zoom,
  groups,
  depthsOf,
  highlight,
  onHover,
  onSelect,
  area,
  drawing,
  onDrawn,
  onCameraChange,
  readout,
  legend,
  controls,
  heightClassName,
}: CastsMapProps) {
  /** The area as it is being drawn */
  const [draft, setDraft] = useState<Box | null>(null)
  const outline = (drawing && draft) || area

  const hasFloor = useSeaFloorShown()
  const columns = useMemo(
    () =>
      hasFloor && depthsOf
        ? groups.map((group) => ({
            ...group,
            casts: withDepths(group.casts, depthsOf),
          }))
        : [],
    [groups, depthsOf, hasFloor]
  )
  // The one pointed at stands out among its neighbours, all the way down
  const marked = useMemo(
    () =>
      hasFloor && depthsOf && highlight
        ? withDepths([highlight], depthsOf)
        : null,
    [highlight, depthsOf, hasFloor]
  )

  // The terrain is pickable too, so only react to the casts
  const castAt = (info: PickingInfo) =>
    info.layer?.id.startsWith(LAYER_PREFIX)
      ? ((info.object as CastPoint | undefined)?.id ?? null)
      : null

  return (
    <DeckMap
      initialLat={initialLat}
      initialLong={initialLong}
      zoom={zoom}
      initialPitch={0}
      heightClassName={heightClassName}
      onHover={(info) => onHover(castAt(info))}
      onClick={(info) => onSelect(castAt(info))}
      onPointerLeave={() => onHover(null)}
      hoverTarget={highlight ? "clickable" : "none"}
      onViewportChange={
        onCameraChange &&
        ((viewport) =>
          onCameraChange({
            lat: viewport.latitude,
            lng: viewport.longitude,
            zoom: toSiteZoom(viewport.zoom),
          }))
      }
      overlayLayers={({ isDark, viewState }) => {
        const ink: [number, number, number] = isDark
          ? [239, 239, 239]
          : [25, 25, 25]
        return [
          ...columns.flatMap(({ id, casts, color, radius }) =>
            castColumnLayers({
              id: `${LAYER_PREFIX}${id}-below`,
              casts,
              color,
              radius: radius * 0.55,
              width: radius * 0.25,
              zoom: viewState.zoom,
              pickable: true,
            })
          ),
          ...(marked
            ? castColumnLayers({
                id: "cast-highlight-below",
                casts: marked,
                color: [...ink, 255],
                radius: 4,
                width: 2.5,
                zoom: viewState.zoom,
              })
            : []),
          // Not among the map's data layers, which are cut along the
          // coast: a dot is a marker, and in an inlet narrower than the dot
          // nothing readable would be left of it
          ...groups.map(
            ({ id, casts, color, radius }) =>
              new ScatterplotLayer<CastPoint>({
                id: LAYER_PREFIX + id,
                data: casts,
                getPosition: (d) => [d.lng, d.lat],
                // Smaller over its line, which it would hide
                getRadius: columns.length ? radius * 0.7 : radius,
                radiusUnits: "pixels",
                getFillColor: color,
                stroked: true,
                // A ring in the map's own tone keeps crowded dots apart
                getLineColor: isDark ? [16, 20, 28, 255] : [255, 255, 255, 255],
                getLineWidth: 1,
                lineWidthUnits: "pixels",
                updateTriggers: {
                  getFillColor: color,
                  getRadius: [radius, columns.length],
                  getLineColor: isDark,
                },
                pickable: true,
                parameters: ON_TOP,
              })
          ),
          outline &&
            new PathLayer<[number, number][]>({
              id: "area-outline",
              data: [boxPath(outline)],
              getPath: (path: [number, number][]) => path,
              getColor: ink,
              getWidth: 2,
              widthUnits: "pixels",
              getDashArray: [6, 5],
              dashJustified: true,
              extensions: dashed,
              updateTriggers: { getColor: isDark },
              parameters: ON_TOP,
            } as never),
          highlight &&
            new ScatterplotLayer<CastPoint>({
              id: "cast-highlight",
              data: [highlight],
              getPosition: (d) => [d.lng, d.lat],
              getRadius: 9,
              radiusUnits: "pixels",
              filled: false,
              stroked: true,
              getLineColor: [...ink, 255],
              getLineWidth: 2.5,
              lineWidthUnits: "pixels",
              updateTriggers: { getLineColor: isDark },
              parameters: ON_TOP,
            }),
        ]
      }}
      overlay={({ viewport }) => (
        <>
          {drawing && (
            <AreaDrawing
              viewport={viewport}
              onDraft={setDraft}
              onDone={(box) => {
                setDraft(null)
                onDrawn(box)
              }}
            />
          )}
          {highlight && readout && !drawing && (
            <MapReadout viewport={viewport} at={highlight}>
              {readout}
            </MapReadout>
          )}
        </>
      )}
      controls={controls}
      landPanels={[{ id: "legend", content: legend, narrow: 184 }]}
    />
  )
}

/** Covers the map while an area is drawn, so that a drag doesn't move it. */
function AreaDrawing({
  viewport,
  onDraft,
  onDone,
}: {
  viewport: Viewport
  onDraft: (box: Box | null) => void
  onDone: (box: Box | null) => void
}) {
  const [start, setStart] = useState<{ x: number; y: number } | null>(null)

  const cancel = useEffectEvent((e: KeyboardEvent) => {
    if (e.key === "Escape") onDone(null)
  })
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => cancel(e)
    window.addEventListener("keydown", onKeyDown)
    return () => window.removeEventListener("keydown", onKeyDown)
  }, [])

  const boxTo = (e: React.PointerEvent) => {
    if (!start) return null
    const frame = e.currentTarget.getBoundingClientRect()
    const [x, y] = [e.clientX - frame.left, e.clientY - frame.top]
    if (Math.min(Math.abs(x - start.x), Math.abs(y - start.y)) < MIN_AREA_PX)
      return null
    // North-south and east-west sides, also on a turned or tilted map
    const corners = [
      viewport.unproject([start.x, start.y], { targetZ: 0 }),
      viewport.unproject([x, y], { targetZ: 0 }),
    ]
    const lngs = corners.map((c) => c[0])
    const lats = corners.map((c) => c[1])
    return {
      west: Math.min(...lngs),
      south: Math.min(...lats),
      east: Math.max(...lngs),
      north: Math.max(...lats),
    }
  }

  return (
    <div
      data-testid="area-drawing"
      className="absolute inset-0 z-[5] cursor-crosshair touch-none"
      onPointerDown={(e) => {
        if (e.button !== 0) return
        e.currentTarget.setPointerCapture(e.pointerId)
        const frame = e.currentTarget.getBoundingClientRect()
        setStart({ x: e.clientX - frame.left, y: e.clientY - frame.top })
      }}
      onPointerMove={(e) => start && onDraft(boxTo(e))}
      onPointerUp={(e) => {
        const box = boxTo(e)
        setStart(null)
        // A click is not an area: the next drag still can be
        if (box) onDone(box)
        else onDraft(null)
      }}
      onPointerCancel={() => {
        setStart(null)
        onDraft(null)
      }}
    />
  )
}
