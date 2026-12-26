"use client"

import { ReactNode, useEffect, useMemo, useRef, useState } from "react"
import type { PickingInfo, Viewport } from "@deck.gl/core"
import { PathStyleExtension } from "@deck.gl/extensions"
import { PathLayer } from "@deck.gl/layers"

import type { ColorScale } from "@/lib/ocean/colormap"
import type { OceanGrid } from "@/lib/ocean/grid"
import type { Held } from "@/lib/ocean/held"
import { cellsIn } from "@/lib/ocean/model-check"
import type { Box } from "@/lib/ocean/types"

import {
  checkDots,
  CheckDotText,
  checkLayers,
  dotAt,
  ModelCheckNote,
  useModelCheck,
  type CheckDot,
  type CheckSpec,
} from "../model-check"
import { curtainLayer, depthScaleOf } from "./curtain-layer"
import DeckMap, {
  DEFAULT_3D_PITCH,
  SEA_LEVEL_OVERLAY,
  toSiteZoom,
} from "./deck-map"
import { fieldLayer, type FieldContour, type FieldNoValue } from "./field-layer"
import {
  heightLayer,
  placeUnder,
  raisedBy,
  raisedViewport,
} from "./height-layer"
import type { LandPanel } from "./land/land-overlay"
import RegionLabels, { type MapRegion } from "./region-labels"
import SectionOverlay, {
  sectionUnder,
  type MapSection,
} from "./section-overlay"
import { depthZ } from "./terrain"
import { useSeaFloorShown } from "./use-terrain-mode"
import { ExplorerWindMark, type MapWind } from "./wind-mark"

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
  /**
   * One value per grid cell (NaN = no data), or null while loading. Held
   * (`hold(array)`, lib/ocean/held.ts): a bare typed array as a prop makes
   * React's development build crawl.
   */
  values: Held<Float32Array> | null
  scale: ColorScale
  /** The next time step and how far towards it to draw (0..1), for playback */
  valuesNext?: Held<Float32Array> | null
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
  /** Areas named on the map with a value each, the most important first */
  regions?: MapRegion[]
  /** The wind, drawn at the mooring it is for */
  wind?: MapWind | null
  onHover: (position: MapPosition | null) => void
  onClick: (position: MapPosition) => void
  /** Called with the visible area after every move. */
  onViewChange?: (view: Box) => void
  /** Called with the camera after every move (e.g. to keep it in the URL). */
  onCameraChange?: (camera: MapCamera) => void
  /**
   * Colour bar etc.: the first of the map's land panels, so on the land
   * when there is room and at the top of the map when there is not
   */
  legend?: ReactNode
  /**
   * How the field compares with measurements: a note under the legend for
   * the water on screen, and dots where it was measured
   */
  check?: CheckSpec
  /**
   * What is under the pointer, shown beside it. On the map rather than in
   * the docked panel, which stays one row of time controls.
   */
  readout?: (MapPosition & { content: ReactNode }) | null
  controls: ReactNode
  /** Legend, switches, charts: on the land when there is room (see DeckMap) */
  landPanels?: LandPanel[]
  /** See DeckMap: min-h and max-h classes for the map */
  heightClassName?: string
  /**
   * `sea-floor` for a field of bottom values: it is drawn on the sea
   * floor's relief where the map has it (see DeckMap's `floorField`), with
   * the button that switches the floor off, which lays the field flat.
   */
  surface?: "sea-level" | "sea-floor"
  /**
   * For a field of one depth below the surface, m (with `sea-floor`): a
   * level sheet at that depth, which the floor rises through where it is
   * shallower
   */
  depth?: number
  /**
   * Draws the field as a surface that stands as high as its values, in one
   * colour, and tilts the map to show it (height-layer.ts). `base` is the
   * value at the map's own level.
   */
  heights?: { base: number; color: [number, number, number] } | null
  /**
   * A cross-section, or the line for one while it is drawn. Once it has its
   * line it stands in the sea over the bare floor, in place of the field.
   */
  section?: MapSection | null
}

const ON_TOP = { depthCompare: "always", depthWriteEnabled: false } as const
const dashed = [new PathStyleExtension({ dash: true })]
/** A pin has to move this far (px) to count as a drag rather than a click. */
const DRAG_THRESHOLD_PX = 3
/** How long the map rests before the model check follows it */
const CHECK_SETTLE_MS = 400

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
  regions,
  onHover,
  onClick,
  onViewChange,
  onCameraChange,
  legend,
  check,
  readout,
  controls,
  landPanels,
  heightClassName,
  surface = "sea-level",
  depth,
  wind,
  heights,
  section,
}: FieldMapProps) {
  const hasSection = !!section && section.points.length > 1
  const onFloor = !hasSection && surface === "sea-floor"
  const field = grid && !hasSection
    ? {
        grid,
        values: values?.array ?? null,
        valuesNext: valuesNext?.array ?? null,
        scale,
        blend,
        contour,
        noValue,
      }
    : null
  const [drag, setDrag] = useState<Drag | null>(null)

  // Raised water hides what is behind it: things at sea are placed on it,
  // and the pointer is on whatever of it is in front
  const raisedAt = (viewport: Viewport) =>
    heights && field ? raisedBy({ ...field, ...heights }, viewport.zoom) : null
  // A sheet at a depth is as far below, where there is a floor to see it on
  const hasFloor = useSeaFloorShown()
  const levelAt = (viewport: Viewport) =>
    onFloor && depth && hasFloor ? depthZ(depth, viewport.zoom) : 0
  const positionAt = (viewport: Viewport, x: number, y: number) => {
    const raised = raisedAt(viewport)
    const [lng, lat] = raised
      ? placeUnder(viewport, [x, y], raised)
      : viewport.unproject([x, y], { targetZ: levelAt(viewport) })
    return { lng, lat }
  }
  const positionOf = (info: PickingInfo): MapPosition | null =>
    !info.coordinate
      ? null
      : info.viewport
        ? positionAt(info.viewport, info.x, info.y)
        : { lng: info.coordinate[0], lat: info.coordinate[1] }

  // ----------------------------------------------------------- cross-section
  const drawn = hasSection ? (section.drawn?.array ?? null) : null
  const depthScale = drawn ? depthScaleOf(drawn) : 1
  const [pointer, setPointer] = useState<MapPosition | null>(null)
  const isPlacing = !!section && !hasSection

  // ----------------------------------------------------------- model check
  const question = check?.question ?? null
  const measured = useModelCheck(question !== null)
  const [checkView, setCheckView] = useState<Box | null>(null)
  const [showDots, setShowDots] = useState(false)
  const [dot, setDot] = useState<CheckDot | null>(null)
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(
    () => () => {
      if (settle.current) clearTimeout(settle.current)
    },
    []
  )
  const questionKey = JSON.stringify(question)
  const dots = useMemo(
    () =>
      measured && question && showDots ? checkDots(measured, question) : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the question's content, not its identity
    [measured, questionKey, showDots]
  )
  const pointedDot = showDots && dot && dots.includes(dot) ? dot : null

  const renderPins = (viewport: Viewport, ground: Viewport) =>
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
              const { lng, lat } = positionAt(ground, dragging.x, dragging.y)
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
      initialPitch={heights ? DEFAULT_3D_PITCH : 0}
      tilted={!!heights || hasSection}
      focus={section?.focus ?? null}
      // Leaving a section, the camera is only set level again
      staysPut
      // the field covers the water, unless it lies on the floor itself
      bathymetry={onFloor || hasSection ? "on" : "off"}
      depthScale={depthScale}
      floorField={
        onFloor && grid
          ? {
              grid,
              values,
              valuesNext,
              scale,
              blend,
              contour,
              noValue,
              depth,
            }
          : null
      }
      // Lettering in the water's own tone has nothing to sit on here: over
      // a colour scale it would need a strong outline, and compete with it
      placeLabels={false}
      fullscreenScale={false}
      hoverTarget={isPlacing ? "clickable" : "none"}
      onHover={(info) => {
        if (section && drawn) {
          section.onHover(
            info.viewport && info.x >= 0
              ? sectionUnder(info.viewport, drawn, [info.x, info.y])
              : null
          )
          return
        }
        if (isPlacing) setPointer(positionOf(info))
        setDot(dotAt(info))
        onHover(positionOf(info))
      }}
      onClick={(info) => {
        const position = positionOf(info)
        if (position) onClick(position)
      }}
      onPointerLeave={() => {
        setDot(null)
        setPointer(null)
        onHover(null)
        section?.onHover(null)
      }}
      onViewportChange={
        (onViewChange || onCameraChange || check) &&
        ((viewport) => {
          const [west, south, east, north] = viewport.getBounds()
          const view = { west, south, east, north }
          onViewChange?.(view)
          if (check) {
            if (settle.current) clearTimeout(settle.current)
            settle.current = setTimeout(
              () => setCheckView(view),
              CHECK_SETTLE_MS
            )
          }
          onCameraChange?.({
            lat: viewport.latitude,
            lng: viewport.longitude,
            zoom: toSiteZoom(viewport.zoom),
          })
        })
      }
      layers={() => [
        // DeckMap draws this only where the basemap has water, so land is
        // never painted over and the coastline is the basemap's own.
        field &&
          heights &&
          heightLayer({ id: "ocean-heights", ...field, ...heights }),
        field &&
          !onFloor &&
          !heights &&
          fieldLayer({
            id: "ocean-field",
            ...field,
            opacity: 0.92,
            // Also tested against the terrain's depth, so in the 3D view
            // hills in front of the water hide it
            parameters: SEA_LEVEL_OVERLAY,
          } as never),
        // Among the data, so drawn on the water only (raised water would
        // hide them)
        regions &&
          !heights &&
          new PathLayer<MapRegion>({
            id: "region-boxes",
            data: regions.filter((r) => r.box),
            getPath: (r: MapRegion) =>
              r.polygon ? [...r.polygon, r.polygon[0]] : boxPath(r.box!),
            // The field's colours are the same in both themes
            getColor: [25, 25, 25, 130],
            getWidth: 1.25,
            widthUnits: "pixels",
            getDashArray: [5, 4],
            dashJustified: true,
            extensions: dashed,
            parameters: SEA_LEVEL_OVERLAY,
          } as never),
      ]}
      overlayLayers={({ isDark, viewState }) => [
        drawn &&
          section?.values &&
          curtainLayer({
            id: "section-curtain",
            section: drawn,
            values: section.values.array,
            valuesNext: section.valuesNext?.array,
            blend: section.blend,
            scale,
            depthScale,
            bearing: viewState.bearing ?? 0,
          }),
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
        ...(dots.length ? checkLayers(dots) : []),
      ]}
      overlay={({ viewport: ground }) => {
        const raised = raisedAt(ground)
        const level = levelAt(ground)
        const viewport = raised
          ? raisedViewport(ground, raised)
          : level
            ? raisedViewport(ground, { liftAt: () => level })
            : ground
        return (
          <>
            <ExplorerWindMark viewport={viewport} at={wind} />
            {regions && <RegionLabels regions={regions} viewport={viewport} />}
            {renderPins(viewport, ground)}
            {section && (
              <SectionOverlay
                section={section}
                viewport={ground}
                pointer={pointer}
              />
            )}
            {pointedDot && measured && question && !drag ? (
              <MapReadout viewport={viewport} at={pointedDot.cell}>
                <CheckDotText
                  check={measured}
                  dot={pointedDot}
                  question={question}
                />
              </MapReadout>
            ) : (
              readout &&
              !drag && (
                <MapReadout viewport={viewport} at={readout}>
                  {readout.content}
                </MapReadout>
              )
            )}
          </>
        )
      }}
      controls={controls}
      landPanels={[
        ...(legend
          ? [
              {
                id: "legend",
                priority: 1,
                content: check ? (
                  <>
                    {legend}
                    <ModelCheckNote
                      check={measured}
                      spec={check}
                      cells={
                        measured && checkView
                          ? cellsIn(measured, checkView)
                          : null
                      }
                      shown={showDots}
                      onShow={setShowDots}
                    />
                  </>
                ) : (
                  legend
                ),
                narrow: 184,
              },
            ]
          : []),
        ...(landPanels ?? []),
      ]}
      heightClassName={heightClassName}
    />
  )
}

/**
 * A small card beside a point on the map. It flips to the other side of the
 * point near the right and bottom edges, so it is never cut off.
 */
export function MapReadout({
  viewport,
  at,
  children,
}: {
  viewport: Viewport
  at: MapPosition
  children: ReactNode
}) {
  const [x, y] = viewport.project([at.lng, at.lat])
  const flipX = x > viewport.width - 260
  const flipY = y > viewport.height - 170
  return (
    <div
      role="status"
      data-testid="readout"
      className="map-surface pointer-events-none absolute z-10 w-max max-w-60 rounded border px-2 py-1 text-xs leading-snug tabular-nums shadow"
      style={{
        left: x,
        top: y,
        transform: `translate(${flipX ? "calc(-100% - 14px)" : "14px"}, ${flipY ? "calc(-100% - 14px)" : "14px"})`,
      }}
    >
      {children}
    </div>
  )
}

export default FieldMap
