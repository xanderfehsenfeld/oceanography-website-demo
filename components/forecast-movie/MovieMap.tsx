"use client"

import { useEffect, useRef, useState, type ReactNode } from "react"
import type { PickingInfo, Viewport } from "@deck.gl/core"
import { PathLayer, ScatterplotLayer } from "@deck.gl/layers"

import { scalePosition, type ColorScale } from "@/lib/ocean/colormap"
import { mercatorY, type OceanGrid } from "@/lib/ocean/grid"
import DeckMap, { SEA_LEVEL_OVERLAY } from "@/components/map/deck/deck-map"
import {
  fieldLayer,
  type FieldContour,
} from "@/components/map/deck/field-layer"
import type { MapPosition } from "@/components/map/deck/field-map"

import type { DrifterAt } from "./drifters"
import type { MovieBounds, MovieInset } from "./movies"
import type { WindAt } from "./wind"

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
  values?: Float32Array | null
  valuesNext?: Float32Array | null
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
  /** at most this tall, px */
  maxHeight?: number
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

/** Width over height of an area on the (Mercator) map */
export function aspectOf({ west, south, east, north }: MovieBounds) {
  const dx = ((east - west) * Math.PI) / 180
  const dy = mercatorY(north) - mercatorY(south)
  return dx / dy
}

/** A map of one area, held still: the movies' frame, with hovering. */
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
}: MovieMapProps) {
  const viewportRef = useRef<Viewport | null>(null)
  // As tall as the area needs at the width there is
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) =>
      setWidth(entry.contentRect.width)
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  // The map fits the area above its credits line
  const wanted =
    Math.max(0, width - SCALE_GUTTER) / aspectOf(bounds) + CREDITS_HEIGHT
  const height = Math.round(
    Math.max(200, Math.min(maxHeight ?? Infinity, wanted || 360))
  )
  // Held to its height, the map is no wider than the area: centred, rather
  // than showing what is beyond the area at its sides
  const narrowTo =
    width && wanted > height
      ? Math.round((height - CREDITS_HEIGHT) * aspectOf(bounds)) + SCALE_GUTTER
      : undefined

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
          values,
          valuesNext: valuesNext ?? null,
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
      className="relative"
      style={{ ["--movie-map-h" as string]: `${height}px` }}
    >
      <div
        className="mx-auto flex"
        style={narrowTo ? { maxWidth: narrowTo } : undefined}
      >
        <DeckMap
          initialLat={(bounds.south + bounds.north) / 2}
          initialLong={(bounds.west + bounds.east) / 2}
          zoom={8}
          initialPitch={0}
          fixedBounds={bounds}
          bathymetry="off"
          placeLabels={false}
          fullscreenScale={false}
          compactAttribution
          heightClassName="h-[var(--movie-map-h)]"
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
                  <div className="map-surface pointer-events-none absolute top-2 right-2 z-[6] w-[min(13rem,45%)] rounded border px-2 py-1.5 text-xs shadow-sm">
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

/**
 * The movies' wind: a circle round the mooring whose radius stands for
 * `knots`, and an arrow from the mooring the way the wind blows, as long as
 * its speed on that scale.
 */
function WindMark({
  viewport,
  mooring,
  wind,
}: {
  viewport: Viewport
  mooring: { lat: number; lon: number; knots: number }
  wind?: WindAt | null
}) {
  const [x, y] = viewport.project([mooring.lon, mooring.lat])
  const radius = Math.round(
    Math.max(26, Math.min(64, Math.min(viewport.width, viewport.height) * 0.12))
  )
  const pad = 8
  const size = 2 * (radius + pad)
  const c = radius + pad
  let arrow: ReactNode = null
  if (wind && wind.knots > 0.05) {
    const length = (wind.knots / mooring.knots) * radius
    const ux = wind.u / Math.hypot(wind.u, wind.v)
    const uy = -wind.v / Math.hypot(wind.u, wind.v)
    const head = Math.min(9, Math.max(5, length * 0.35))
    const tx = c + ux * length
    const ty = c + uy * length
    const bx = tx - ux * head
    const by = ty - uy * head
    arrow = (
      <>
        <line
          x1={c}
          y1={c}
          x2={bx}
          y2={by}
          strokeWidth={2.5}
          className="stroke-current"
        />
        <polygon
          points={`${tx},${ty} ${bx - uy * head * 0.55},${by + ux * head * 0.55} ${bx + uy * head * 0.55},${by - ux * head * 0.55}`}
          className="fill-current"
        />
      </>
    )
  }
  return (
    <>
      <svg
        aria-hidden
        width={size}
        height={size}
        className="pointer-events-none absolute top-0 left-0 z-[5] overflow-visible text-neutral-900 dark:text-neutral-100"
        style={{ transform: `translate(${x - c}px, ${y - c}px)` }}
      >
        <circle
          cx={c}
          cy={c}
          r={radius}
          fill="none"
          strokeWidth={1.25}
          className="stroke-current opacity-60"
        />
        {arrow}
        <circle cx={c} cy={c} r={3.5} className="fill-current" />
      </svg>
      <span
        aria-hidden
        className="pointer-events-none absolute top-0 left-0 z-[5] rounded bg-white/45 px-1 text-center text-[10px] leading-tight text-neutral-900 italic dark:bg-black/35 dark:text-neutral-100"
        style={{
          transform: `translate(${x + radius * 0.72}px, ${y + radius * 0.72}px)`,
        }}
      >
        {mooring.knots} knot
        <br />
        wind
      </span>
    </>
  )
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
