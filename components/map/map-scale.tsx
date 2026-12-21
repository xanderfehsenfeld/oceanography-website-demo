import { useEffect, useRef } from "react"
import * as d3 from "d3"

import { insetScaleTicks } from "./map-utils"

// ─── Layout constants ─────────────────────────────────────────────────────────
//
// The map's buttons are h-11 (44px) and sit 10px from the map's edges, so
// their centre line is 10 + 22 = 32px from the edge. In fullscreen the axis
// *line* is drawn on that line, so it visually aligns with the buttons.
const BUTTON_MIDPOINT = 32 // px from the map edge
const TICK_LENGTH = 6 // px
const LABEL_GAP = 3 // px between a tick and its label

// ─── Bounds ──────────────────────────────────────────────────────────────────

/** Visible extent of the map, in degrees. */
export interface MapBounds {
  west: number
  east: number
  north: number
  south: number
}

const axisDomain = (bounds: MapBounds, isHorizontal: boolean) =>
  isHorizontal
    ? { min: bounds.west, max: bounds.east }
    : { min: bounds.north, max: bounds.south }

// ─── NormalMapScale ───────────────────────────────────────────────────────────
//
// Sits outside the map in the page flow (above/left of it).

export function NormalMapScale({
  isHorizontal,
  bounds,
}: {
  isHorizontal: boolean
  bounds: MapBounds
}) {
  const { min, max } = axisDomain(bounds, isHorizontal)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const div = ref.current
    if (!div) return

    const length = isHorizontal
      ? div.getBoundingClientRect().width
      : div.getBoundingClientRect().height

    const scale = d3.scaleLinear().domain([min, max]).range([0, length])

    d3.select(div)
      .select("svg")
      .attr(isHorizontal ? "width" : "height", "100%")
      .attr(isHorizontal ? "height" : "width", "30px")
      .select("g")
      .attr(
        "transform",
        `translate(${isHorizontal ? 0 : 30}, ${isHorizontal ? 25 : 0})`
      )
      .call(
        (isHorizontal
          ? d3.axisTop(scale).ticks(4)
          : d3.axisLeft(scale).ticks(4)) as any
      )
  }, [min, max])

  return (
    <div
      ref={ref}
      style={
        isHorizontal
          ? undefined
          : { position: "absolute", top: 24, left: 0, marginLeft: "-10px" }
      }
      className={`hidden md:block ${isHorizontal ? "h-6 w-full" : "h-full w-7"}`}
    >
      <svg>
        <g></g>
      </svg>
    </div>
  )
}

// ─── FullscreenMapScale ───────────────────────────────────────────────────────
//
// Drawn inside the map, along its top and left edges. Each scale only covers
// the free space between the controls on its edge (`insetStart` / `insetEnd`,
// measured by DeckMap), and the values shown are those under that part of the
// edge, not the full edge-to-edge range. It sits below the controls in
// stacking order and ignores the pointer.

export function FullscreenMapScale({
  isHorizontal,
  bounds,
  totalPx,
  insetStart,
  insetEnd,
}: {
  isHorizontal: boolean
  bounds: MapBounds
  /** Length of the map edge the scale runs along, in pixels */
  totalPx: number
  /** Pixels to keep clear at the start (left / top) and end of that edge */
  insetStart: number
  insetEnd: number
}) {
  const { min, max } = axisDomain(bounds, isHorizontal)
  const scale = insetScaleTicks({
    min,
    max,
    totalPx,
    insetStart,
    insetEnd,
    isHorizontal,
  })
  // Not enough room between the controls
  if (!scale) return null

  const { length, ticks, tickCount } = scale
  const format = d3.tickFormat(
    ticks[0]?.value ?? 0,
    ticks[ticks.length - 1]?.value ?? 1,
    tickCount
  )
  const labelOffset = TICK_LENGTH + LABEL_GAP

  return (
    <svg
      data-testid={`map-scale-${isHorizontal ? "x" : "y"}`}
      aria-hidden
      // Line and ticks in the controls' text colour (dark on the light map,
      // light on the dark map)
      className="pointer-events-none absolute z-10 hidden overflow-visible text-map-panel-foreground md:block"
      style={
        isHorizontal
          ? { top: BUTTON_MIDPOINT, left: insetStart, width: length, height: 1 }
          : { top: insetStart, left: BUTTON_MIDPOINT, width: 1, height: length }
      }
    >
      <path
        d={
          isHorizontal
            ? `M0,${TICK_LENGTH}V0H${length}V${TICK_LENGTH}`
            : `M${TICK_LENGTH},0H0V${length}H${TICK_LENGTH}`
        }
        fill="none"
        stroke="currentColor"
      />
      {ticks.map(({ value, offset }) => (
        <g
          key={value}
          transform={
            isHorizontal ? `translate(${offset},0)` : `translate(0,${offset})`
          }
        >
          <line
            {...(isHorizontal ? { y2: TICK_LENGTH } : { x2: TICK_LENGTH })}
            stroke="currentColor"
          />
          {/* A halo in the controls' surface colour keeps the label readable over
              both the land and the water */}
          <text
            {...(isHorizontal
              ? { y: labelOffset, dy: "0.71em", textAnchor: "middle" }
              : { x: labelOffset, dy: "0.32em", textAnchor: "start" })}
            className="fill-map-panel-foreground stroke-map-panel text-[10px] tabular-nums [paint-order:stroke] [stroke-linejoin:round] [stroke-width:3px]"
          >
            {format(value)}
          </text>
        </g>
      ))}
    </svg>
  )
}

// ─── MapScale (unified export) ────────────────────────────────────────────────

const MapScale = ({
  isHorizontal,
  bounds,
  fullscreen,
}: {
  isHorizontal: boolean
  /** null hides the axis, e.g. when the camera is pitched or rotated */
  bounds: MapBounds | null
  /** Draw inside the map, between the controls on this edge */
  fullscreen?: { totalPx: number; insetStart: number; insetEnd: number }
}) => {
  if (!bounds) {
    // Keep the horizontal axis's row in normal mode so the map doesn't jump.
    // (The vertical axis is absolutely positioned and takes no space.)
    return fullscreen || !isHorizontal ? null : (
      <div className="hidden h-6 w-full md:block" />
    )
  }
  if (fullscreen) {
    return (
      <FullscreenMapScale
        isHorizontal={isHorizontal}
        bounds={bounds}
        {...fullscreen}
      />
    )
  }
  return <NormalMapScale isHorizontal={isHorizontal} bounds={bounds} />
}

export default MapScale
