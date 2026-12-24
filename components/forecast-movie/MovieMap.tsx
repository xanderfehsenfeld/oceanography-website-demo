"use client"

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import type { PickingInfo, Viewport } from "@deck.gl/core"
import { PathLayer, ScatterplotLayer } from "@deck.gl/layers"

import { scalePosition, type ColorScale } from "@/lib/ocean/colormap"
import type { OceanGrid } from "@/lib/ocean/grid"
import type { Held } from "@/lib/ocean/held"
import type { WindAt } from "@/lib/ocean/wind"
import DeckMap, { SEA_LEVEL_OVERLAY } from "@/components/map/deck/deck-map"
import {
  fieldLayer,
  type FieldContour,
} from "@/components/map/deck/field-layer"
import type { MapPosition } from "@/components/map/deck/field-map"
import WindMark from "@/components/map/deck/wind-mark"

import type { DrifterAt } from "./drifters"
import { aspectOf, openingBounds } from "./map-height"
import type { MovieBounds, MovieInset } from "./movies"

const ON_TOP = { depthCompare: "always", depthWriteEnabled: false } as const
/** The map's left padding for its latitude scale (DeckMap's md:pl-5) */
const SCALE_GUTTER = 20
/** The one-line credits under the map (compact attribution), px */
const CREDITS_HEIGHT = 20

export interface MovieMapProps {
  bounds: MovieBounds
  /** what the map shows, for screen readers */
  label: string
  grid?: OceanGrid | null
  /** Held (lib/ocean/held.ts): bare arrays as props make playback crawl in dev */
  values?: Held<Float32Array> | null
  valuesNext?: Held<Float32Array> | null
  blend?: number
  scale?: ColorScale | null
  contour?: FieldContour | null
  isobaths?: { depth: number; path: [number, number][] }[]
  /** the movie's mooring: a dot, and the wind in a circle around it */
  mooring?: { lat: number; lon: number; knots: number } | null
  wind?: WindAt | null
  drifters?: {
    now: DrifterAt[]
    trails: { path: [number, number][]; speed: number }[]
    scale: ColorScale
  } | null
  /** areas shown in close-up, outlined in their colours */
  insets?: MovieInset[]
  star?: MovieInset["star"]
  /** colour bar etc., in the top right as in the movies */
  legend?: ReactNode
  /** the forecast's name in the bottom left, as in the movies */
  stamp?: string
  /** what is under the pointer, or null for nothing to say */
  describe: (at: MapPosition, viewport: Viewport) => ReactNode | null
  /** Called with what is under the pointer (null when it leaves) */
  onPoint?: (at: MapPosition | null) => void
  /** Called with a click (or tap) on the map */
  onPick?: (at: MapPosition, viewport: Viewport | null) => void
  /** the point whose forecast is charted beside the map, ringed */
  picked?: MapPosition | null
  /** at most this tall, px, unless its window is stretched to its row */
  maxHeight?: number
  /** opens filled with the area, cropped north and south, not all of it */
  opensFilled?: boolean
  /** latitude and longitude along the edges (from md up) */
  showScale?: boolean
}

/** A colour of the scale as deck.gl's [r, g, b, a] */
export function rgbaOf(scale: ColorScale, v: number, alpha = 255) {
  const c = scale.lut[Math.round(scalePosition(scale, v) * 255)]
  return [c & 255, (c >>> 8) & 255, (c >>> 16) & 255, alpha] as [
    number,
    number,
    number,
    number,
  ]
}

/** A map of one area, the movies' frame: it zooms and pans within that. */
export default function MovieMap({
  bounds,
  label,
  grid,
  values,
  valuesNext,
  blend = 0,
  scale,
  contour,
  isobaths,
  mooring,
  wind,
  drifters,
  insets,
  star,
  legend,
  stamp,
  describe,
  onPoint,
  onPick,
  picked,
  maxHeight,
  opensFilled = false,
  showScale = true,
}: MovieMapProps) {
  const viewportRef = useRef<Viewport | null>(null)
  // At least as tall as the area needs at the width there is; it fills the
  // window it is in, which its row can make taller
  const ref = useRef<HTMLDivElement>(null)
  const [{ width, height: filled }, setSize] = useState({ width: 0, height: 0 })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) =>
      setSize({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      })
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  // The map fits the area above its credits line. Held to its height, it
  // shows more to the sides, never more to the north or south
  const wanted =
    Math.max(0, width - (showScale ? SCALE_GUTTER : 0)) / aspectOf(bounds) +
    CREDITS_HEIGHT
  const height = Math.round(
    Math.max(120, Math.min(maxHeight ?? Infinity, wanted || 360))
  )

  const mooringLat = mooring?.lat
  const opening = useMemo(
    () =>
      opensFilled && width && filled
        ? openingBounds(
            bounds,
            (width - SCALE_GUTTER) / (filled - SCALE_GUTTER - CREDITS_HEIGHT),
            mooringLat,
            insets?.map((inset) => inset.bounds)
          )
        : null,
    [opensFilled, width, filled, bounds, mooringLat, insets]
  )

  const [hover, setHover] = useState<MapPosition | null>(null)
  const point = (info: PickingInfo) => {
    const at = info.coordinate
      ? { lng: info.coordinate[0], lat: info.coordinate[1] }
      : null
    setHover(at)
    onPoint?.(at)
  }

  const field =
    grid && values && scale
      ? fieldLayer({
          id: "movie-field",
          grid,
          values: values.array,
          valuesNext: valuesNext?.array ?? null,
          blend,
          scale,
          contour,
          opacity: 0.95,
          parameters: SEA_LEVEL_OVERLAY,
        } as never)
      : null

  return (
    <div
      ref={ref}
      role="img"
      aria-label={label}
      className={`relative min-h-[var(--movie-map-h)] flex-1 ${
        showScale ? "md:min-h-[calc(var(--movie-map-h)+1.5rem)]" : ""
      }`}
      style={{ ["--movie-map-h" as string]: `${height}px` }}
    >
      {/* DeckMap's longitude scale (h-6, from md up) is on top of its height */}
      <div className={`absolute inset-0 flex ${showScale ? "md:pb-6" : ""}`}>
        <DeckMap
          initialLat={(bounds.south + bounds.north) / 2}
          initialLong={(bounds.west + bounds.east) / 2}
          zoom={8}
          initialPitch={0}
          fixedBounds={bounds}
          zoomable
          openingBounds={opening}
          bathymetry="off"
          placeLabels={false}
          fullscreenScale={false}
          showScale={showScale}
          compactAttribution
          heightClassName="h-full"
          onHover={point}
          onClick={(info) => {
            point(info)
            if (info.coordinate)
              onPick?.(
                { lng: info.coordinate[0], lat: info.coordinate[1] },
                viewportRef.current
              )
          }}
          onPointerLeave={() => {
            setHover(null)
            onPoint?.(null)
          }}
          layers={() => [
            field,
            isobaths?.length
              ? new PathLayer<{ path: [number, number][] }>({
                  id: "isobaths",
                  data: isobaths,
                  getPath: (d: { path: [number, number][] }) => d.path,
                  getColor: [20, 20, 20, 170],
                  getWidth: 1,
                  widthUnits: "pixels",
                  parameters: SEA_LEVEL_OVERLAY,
                } as never)
              : null,
          ]}
          overlayLayers={() => [
            drifters &&
              new PathLayer<{ path: [number, number][]; speed: number }>({
                id: "drifter-trails",
                data: drifters.trails,
                getPath: (d: { path: [number, number][] }) => d.path,
                getColor: (d: { speed: number }) =>
                  rgbaOf(drifters.scale, d.speed, 150),
                getWidth: 1.5,
                widthUnits: "pixels",
                parameters: ON_TOP,
                updateTriggers: { getColor: drifters.scale },
              } as never),
            drifters &&
              new ScatterplotLayer<DrifterAt>({
                id: "drifters",
                data: drifters.now,
                getPosition: (d: DrifterAt) => [d.lon, d.lat],
                getFillColor: (d: DrifterAt) => rgbaOf(drifters.scale, d.speed),
                getLineColor: [0, 0, 0, 160],
                lineWidthMinPixels: 0.5,
                stroked: true,
                getRadius: 2.8,
                radiusUnits: "pixels",
                parameters: ON_TOP,
                updateTriggers: { getFillColor: drifters.scale },
              } as never),
            insets?.length
              ? new PathLayer<MovieInset>({
                  id: "inset-boxes",
                  data: insets,
                  getPath: ({ bounds: b }: MovieInset) => [
                    [b.west, b.south],
                    [b.east, b.south],
                    [b.east, b.north],
                    [b.west, b.north],
                    [b.west, b.south],
                  ],
                  getColor: (d: MovieInset) => hexToRgba(d.color),
                  getWidth: 2.5,
                  widthUnits: "pixels",
                  parameters: ON_TOP,
                } as never)
              : null,
          ]}
          overlay={({ viewport }) => {
            viewportRef.current = viewport
            const said = hover && describe(hover, viewport)
            return (
              <>
                {mooring && (
                  <WindMark viewport={viewport} mooring={mooring} wind={wind} />
                )}
                {star && <Star viewport={viewport} {...star} />}
                {picked && <Picked viewport={viewport} at={picked} />}
                {legend && (
                  <div className="map-surface pointer-events-none absolute top-2 right-2 z-[6] w-[min(13rem,max(45%,9rem),calc(100%-3.5rem))] rounded border px-2 py-1.5 text-xs shadow-sm">
                    {legend}
                  </div>
                )}
                {stamp && (
                  <span className="pointer-events-none absolute bottom-1.5 left-2 z-[6] text-[11px] text-neutral-700 opacity-80 dark:text-neutral-300">
                    {stamp}
                  </span>
                )}
                {hover && said && (
                  <Readout viewport={viewport} at={hover}>
                    {said}
                  </Readout>
                )}
              </>
            )
          }}
        />
      </div>
    </div>
  )
}

function hexToRgba(hex: string): [number, number, number, number] {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 255]
}

function Star({
  viewport,
  lat,
  lon,
  label,
}: {
  viewport: Viewport
  lat: number
  lon: number
  label: string
}) {
  const [x, y] = viewport.project([lon, lat])
  const r = 9
  const points = Array.from({ length: 10 }, (_, i) => {
    const a = (Math.PI / 5) * i - Math.PI / 2
    const d = i % 2 ? r * 0.45 : r
    return `${r + d * Math.cos(a)},${r + d * Math.sin(a)}`
  }).join(" ")
  return (
    <svg
      role="img"
      aria-label={label}
      width={2 * r}
      height={2 * r}
      className="pointer-events-none absolute top-0 left-0 z-[5]"
      style={{ transform: `translate(${x - r}px, ${y - r}px)` }}
    >
      <title>{label}</title>
      <polygon
        points={points}
        fill="#f59e0b"
        stroke="#7c2d12"
        strokeWidth={1}
      />
    </svg>
  )
}

/**
 * What is under the pointer, beside it: on the side of the point with more
 * room, and never past the map's edges (these maps can be narrow).
 */
function Readout({
  viewport,
  at,
  children,
}: {
  viewport: Viewport
  at: MapPosition
  children: ReactNode
}) {
  const [x, y] = viewport.project([at.lng, at.lat])
  const left = x > viewport.width / 2
  const up = y > viewport.height - 90
  return (
    <div
      role="status"
      data-testid="readout"
      className="map-surface pointer-events-none absolute z-10 w-max rounded border px-2 py-1 text-xs leading-snug tabular-nums shadow"
      style={{
        maxWidth: Math.max(
          140,
          Math.min(240, (left ? x : viewport.width - x) - 18)
        ),
        ...(left ? { right: viewport.width - x + 12 } : { left: x + 12 }),
        ...(up ? { bottom: viewport.height - y + 12 } : { top: y + 12 }),
      }}
    >
      {children}
    </div>
  )
}

/** The point charted beside the map: a ring with a cross */
function Picked({ viewport, at }: { viewport: Viewport; at: MapPosition }) {
  const [x, y] = viewport.project([at.lng, at.lat])
  return (
    <svg
      aria-hidden
      width={22}
      height={22}
      className="pointer-events-none absolute top-0 left-0 z-[5] text-neutral-900 dark:text-white"
      style={{ transform: `translate(${x - 11}px, ${y - 11}px)` }}
    >
      <circle
        cx={11}
        cy={11}
        r={8}
        fill="none"
        stroke="white"
        strokeWidth={4}
        opacity={0.8}
      />
      <circle
        cx={11}
        cy={11}
        r={8}
        fill="none"
        className="stroke-current"
        strokeWidth={2}
      />
      <path d="M11 6v10M6 11h10" className="stroke-current" strokeWidth={1.5} />
    </svg>
  )
}
