"use client"

import { ReactNode, useState } from "react"
import type { PickingInfo, Viewport } from "@deck.gl/core"
import { MaskExtension, PathStyleExtension } from "@deck.gl/extensions"
import { PathLayer } from "@deck.gl/layers"

import type { ColorScale } from "@/lib/ocean/colormap"
import type { OceanGrid } from "@/lib/ocean/grid"
import type { Box } from "@/lib/ocean/types"

import DeckMap, { SEA_LEVEL_OVERLAY, toSiteZoom } from "./deck-map"
import {
  fieldLayer,
  type FieldContour,
  type FieldNoValue,
} from "./field-layer"
import { waterMaskLayer } from "./water-mask"

export interface MapPin {
  id: number
  lat: number
  lng: number
  /** shown inside the marker, so identity never depends on colour alone */
  label: string
  color: string
}

export interface MapPosition {
  lat: number
  lng: number
}

export interface MapCamera extends MapPosition {
  /** in the site's (Leaflet) zoom scale */
  zoom: number
}

export interface FieldMapProps {
  initialLat: number
  initialLong: number
  /** Initial zoom, in the site's (Leaflet) zoom scale */
  zoom: number
  grid: OceanGrid | undefined
  /** One value per grid cell (NaN = no data), or null while loading */
  values: Float32Array | null
  scale: ColorScale
  /** The next time step and how far towards it to draw (0..1), for playback */
  valuesNext?: Float32Array | null
  blend?: number
  /** Outline the area below a value; drawn from the same values as the colours */
  contour?: FieldContour | null
  /** Draw cells holding NO_VALUE (field-layer.ts) flat and hatched */
  noValue?: FieldNoValue | null
  pins: MapPin[]
  /** Return false to refuse the move (e.g. dropped on land). */
  onMovePin: (id: number, lat: number, lng: number) => boolean
  /** Dashed outline of the area being averaged */
  regionBox: Box | null
  /** [lng, lat] corners of a region that isn't a box; drawn instead of `regionBox` */
  regionOutline?: [number, number][] | null
  onHover: (position: MapPosition | null) => void
  onClick: (position: MapPosition) => void
  /** Called with the visible area after every move. */
  onViewChange?: (view: Box) => void
  /** Called with the camera after every move (e.g. to keep it in the URL). */
  onCameraChange?: (camera: MapCamera) => void
  /** Colour bar etc., shown at the top of the map */
  legend?: ReactNode
  controls: ReactNode
}

const ON_TOP = { depthCompare: "always", depthWriteEnabled: false } as const
const dashed = [new PathStyleExtension({ dash: true })]
const WATER_MASK_ID = "ocean-water-mask"
const maskedByWater = [new MaskExtension()]
/** A pin has to move this far (px) to count as a drag rather than a click. */
const DRAG_THRESHOLD_PX = 3

const positionOf = (info: PickingInfo): MapPosition | null =>
  info.coordinate ? { lng: info.coordinate[0], lat: info.coordinate[1] } : null

const boxPath = (b: Box): [number, number][] => [
  [b.west, b.south],
  [b.east, b.south],
  [b.east, b.north],
  [b.west, b.north],
  [b.west, b.south],
]

interface Drag {
  id: number
  /** pointer position when the drag started */
  clientX: number
  clientY: number
  /** pin position (map pixels) when the drag started, and now */
  startX: number
  startY: number
  x: number
  y: number
}

/**
 * The deck.gl map with a gridded ocean field on it, numbered draggable pins
 * and an optional region outline.
 */
function FieldMap({
  initialLat,
  initialLong,
  zoom,
  grid,
  values,
  scale,
  valuesNext,
  blend,
  contour,
  noValue,
  pins,
  onMovePin,
  regionBox,
  regionOutline,
  onHover,
  onClick,
  onViewChange,
  onCameraChange,
  legend,
  controls,
}: FieldMapProps) {
  const [drag, setDrag] = useState<Drag | null>(null)

  const renderPins = (viewport: Viewport) =>
    pins.map((pin) => {
      const dragging = drag?.id === pin.id ? drag : null
      const [x, y] = dragging
        ? [dragging.x, dragging.y]
        : viewport.project([pin.lng, pin.lat])
      return (
        <button
          key={pin.id}
          type="button"
          title={`Pin ${pin.label}: drag to move`}
          aria-label={`Pin ${pin.label}`}
          data-testid={`map-pin-${pin.label}`}
          className="absolute z-10 h-[26px] w-[26px] -translate-x-1/2 -translate-y-1/2 touch-none rounded-full border-2 border-white text-center text-[13px] leading-[22px] font-semibold text-white shadow-[0_0_0_1px_rgba(0,0,0,.45),0_1px_3px_rgba(0,0,0,.4)] select-none"
          style={{
            left: x,
            top: y,
            background: pin.color,
            cursor: dragging ? "grabbing" : "grab",
          }}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            setDrag({
              id: pin.id,
              clientX: e.clientX,
              clientY: e.clientY,
              startX: x,
              startY: y,
              x,
              y,
            })
          }}
          onPointerMove={(e) => {
            if (!dragging) return
            setDrag({
              ...dragging,
              x: dragging.startX + e.clientX - dragging.clientX,
              y: dragging.startY + e.clientY - dragging.clientY,
            })
          }}
          onPointerUp={() => {
            if (!dragging) return
            const moved = Math.hypot(
              dragging.x - dragging.startX,
              dragging.y - dragging.startY
            )
            if (moved >= DRAG_THRESHOLD_PX) {
              const [lng, lat] = viewport.unproject([dragging.x, dragging.y], {
                targetZ: 0,
              })
              // When refused the pin goes back to where it was
              onMovePin(pin.id, lat, lng)
            }
            setDrag(null)
          }}
          onPointerCancel={() => setDrag(null)}
        >
          {pin.label}
        </button>
      )
    })

  return (
    <DeckMap
      initialLat={initialLat}
      initialLong={initialLong}
      zoom={zoom}
      initialPitch={0}
      fullscreenScale={false}
      cursor="crosshair"
      onHover={(info) => onHover(positionOf(info))}
      onClick={(info) => {
        const position = positionOf(info)
        if (position) onClick(position)
      }}
      onPointerLeave={() => onHover(null)}
      onViewportChange={
        (onViewChange || onCameraChange) &&
        ((viewport) => {
          const [west, south, east, north] = viewport.getBounds()
          onViewChange?.({ west, south, east, north })
          onCameraChange?.({
            lat: viewport.latitude,
            lng: viewport.longitude,
            zoom: toSiteZoom(viewport.zoom),
          })
        })
      }
      layers={({ isDark }) => [
        // The field is only drawn where the basemap has water, so land is
        // never painted over and the coastline is the basemap's own.
        grid &&
          waterMaskLayer(WATER_MASK_ID, [
            grid.bounds.west,
            grid.bounds.south,
            grid.bounds.east,
            grid.bounds.north,
          ]),
        grid &&
          fieldLayer({
            id: "ocean-field",
            grid,
            values,
            scale,
            valuesNext,
            blend,
            contour,
            noValue,
            opacity: 0.92,
            extensions: maskedByWater,
            maskId: WATER_MASK_ID,
            // Also tested against the terrain's depth, so in the 3D view
            // hills in front of the water hide it
            parameters: SEA_LEVEL_OVERLAY,
          } as never),
        (regionOutline || regionBox) &&
          new PathLayer<[number, number][]>({
            id: "region-outline",
            data: [
              regionOutline
                ? [...regionOutline, regionOutline[0]]
                : boxPath(regionBox!),
            ],
            getPath: (path: [number, number][]) => path,
            getColor: isDark ? [239, 239, 239] : [25, 25, 25],
            getWidth: 2,
            widthUnits: "pixels",
            getDashArray: [6, 5],
            dashJustified: true,
            extensions: dashed,
            parameters: ON_TOP,
          } as never),
      ]}
      overlay={({ viewport }) => (
        <>
          {legend && (
            <div className="absolute top-2.5 left-[4.25rem] z-10 max-w-[calc(100%-5rem)]">
              {legend}
            </div>
          )}
          {renderPins(viewport)}
        </>
      )}
      controls={controls}
    />
  )
}

export default FieldMap
