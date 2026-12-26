"use client"

import { useState } from "react"
import type { Viewport } from "@deck.gl/core"

import {
  SECTION_LAYERS,
  type DrawnSection,
  type LinePoint,
} from "@/lib/ocean/draw-section"
import type { Held } from "@/lib/ocean/held"
import { shownUnit } from "@/lib/units"
import type { SectionHover } from "@/components/charts/section-plot"
import { useUnitSystem } from "@/components/settings/unit-system"

import { depthScaleOf } from "./curtain-layer"
import type { MapFocus } from "./deck-map"
import { depthZ } from "./terrain"

/** A cross-section on the map, or the line for one while it is being drawn */
export interface MapSection {
  /** The corners of the line: fewer than two while it is being placed */
  points: LinePoint[]
  /** A corner was dragged, added or taken away */
  onPoints: (points: LinePoint[]) => void
  /** Where the water is along it, once that is known */
  drawn: Held<DrawnSection> | null
  /** One value per station and depth, or null while they load */
  values: Held<Float32Array> | null
  valuesNext: Held<Float32Array> | null
  blend: number
  /** Shared with the plot, so that each shows what is pointed at on the other */
  hover: SectionHover | null
  onHover: (hover: SectionHover | null) => void
  /** The line the camera turns to face, when it has been placed */
  focus: MapFocus | null
}

/** More corners than this only get in each other's way */
const MAX_POINTS = 8
const DRAG_THRESHOLD_PX = 3
/** Labels of depths closer together than this would touch, px */
const MIN_TICK_PX = 15
/** The pointer this close to the line, px, is on it */
const NEAR_PX = 14
/** In whichever unit depths are shown in */
const TICKS = [
  10, 20, 50, 100, 200, 300, 500, 1000, 1500, 2000, 3000, 5000, 7500, 10_000,
]

const HALO = {
  stroke: "#fff",
  strokeWidth: 3.5,
  strokeLinejoin: "round",
  paintOrder: "stroke",
} as const

type Place = Pick<Viewport, "project" | "zoom">

const at = (
  viewport: Place,
  section: DrawnSection,
  station: number,
  depth: number,
  scale = depthScaleOf(section)
) =>
  viewport.project([
    section.lon[station],
    section.lat[station],
    depthZ(depth, viewport.zoom) * scale,
  ]) as [number, number]

/**
 * What part of a section is under a pixel of the map: the station and the
 * depth on the curtain itself, only the station beside its line on the water,
 * null further away.
 */
export function sectionUnder(
  viewport: Place,
  section: DrawnSection,
  [x, y]: [number, number]
): SectionHover | null {
  const last = section.km.length - 1
  let beside: number | null = null
  let nearest = NEAR_PX
  let on: SectionHover | null = null
  let lowest = -Infinity
  const scale = depthScaleOf(section)
  const deep = section.seabed[section.deepest]
  // Straight down is not straight down the screen: away from the middle of a
  // tilted map it leans. Where a station is at the height of the pixel
  const leaning = (s: number, [topX, topY]: [number, number]) => {
    const [x1, y1] = at(viewport, section, s, deep, scale)
    return y1 > topY ? topX + ((x1 - topX) * (y - topY)) / (y1 - topY) : topX
  }
  let left = at(viewport, section, 0, 0, scale)
  let leftX = leaning(0, left)
  for (let s = 0; s <= last; s++) {
    const right = s < last ? at(viewport, section, s + 1, 0, scale) : left
    const rightX = s < last ? leaning(s + 1, right) : leftX
    const away = Math.hypot(left[0] - x, left[1] - y)
    if (away < nearest) {
      nearest = away
      beside = s
    }
    const isAcross = leftX !== rightX && (leftX - x) * (rightX - x) <= 0
    if (s < last && isAcross) {
      const t = (x - leftX) / (rightX - leftX)
      const station = t < 0.5 ? s : s + 1
      const floor = section.seabed[station]
      const top = left[1] + (right[1] - left[1]) * t
      const foot = at(viewport, section, station, floor, scale)[1]
      // Of two folds of a line with corners, the one further down the screen
      // is in front
      if (floor > 0 && y >= top && y <= foot && top > lowest) {
        lowest = top
        let layer = 0
        let off = Infinity
        for (let k = 0; k < SECTION_LAYERS; k++) {
          const depth = section.depths[station * SECTION_LAYERS + k]
          const d = Math.abs(
            at(viewport, section, station, depth, scale)[1] - y
          )
          if (d < off) {
            off = d
            layer = k
          }
        }
        on = { station, layer }
      }
    }
    left = right
    leftX = rightX
  }
  return on ?? (beside === null ? null : { station: beside, layer: null })
}

const line = (points: [number, number][]) =>
  points.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" ")

const letter = (i: number, count: number) =>
  i === 0 ? "A" : i === count - 1 ? "B" : ""

interface Drag {
  index: number
  /** Where the pointer and the corner were when it began, px */
  pointer: [number, number]
  corner: [number, number]
  /** The line then, with the corner that is dragged in it */
  points: LinePoint[]
  hasMoved: boolean
}

/**
 * All of a cross-section on the map but its colours (curtain-layer.ts): the
 * line and the sea floor under it, its depths, what is pointed at, and the
 * handles to move it by.
 */
export default function SectionOverlay({
  section: { points, onPoints, drawn, hover },
  viewport,
  pointer,
}: {
  section: MapSection
  viewport: Viewport
  /** Where the pointer is on the map, for the end that is not placed yet */
  pointer: { lat: number; lng: number } | null
}) {
  const depthUnit = shownUnit("m", useUnitSystem())
  const [drag, setDrag] = useState<Drag | null>(null)
  const corners = points.map(
    ([lat, lng]) => viewport.project([lng, lat]) as [number, number]
  )
  const section = points.length > 1 ? (drawn?.array ?? null) : null

  const handle = (index: number, corner: [number, number], isNew: boolean) => {
    const withIt = (): LinePoint[] => {
      if (!isNew) return points
      const [lng, lat] = viewport.unproject(corner)
      return [...points.slice(0, index), [lat, lng], ...points.slice(index)]
    }
    return {
      onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        setDrag({
          index,
          pointer: [e.clientX, e.clientY],
          corner,
          points: withIt(),
          hasMoved: false,
        })
      },
      onPointerMove: (e: React.PointerEvent<HTMLElement>) => {
        if (!drag) return
        const dx = e.clientX - drag.pointer[0]
        const dy = e.clientY - drag.pointer[1]
        if (!drag.hasMoved && Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return
        if (!drag.hasMoved) setDrag({ ...drag, hasMoved: true })
        const [lng, lat] = viewport.unproject([
          drag.corner[0] + dx,
          drag.corner[1] + dy,
        ])
        onPoints(
          drag.points.map((p, i): LinePoint =>
            i === drag.index ? [lat, lng] : p
          )
        )
      },
      onPointerUp: () => setDrag(null),
      onPointerCancel: () => setDrag(null),
    }
  }

  // While a new corner is dragged the points have it already: the handle it
  // began as must stay, as it holds the pointer
  const places =
    points.length > 1 && (points.length < MAX_POINTS || drag !== null)
  const middles = places
    ? corners.slice(1).map((b, i) => ({
        index: i + 1,
        corner: [(corners[i][0] + b[0]) / 2, (corners[i][1] + b[1]) / 2] as [
          number,
          number,
        ],
      }))
    : []

  // What the map's cards are to keep off: the line, and the curtain under it
  const drawnAt = section
    ? [
        ...corners,
        at(viewport, section, section.deepest, section.seabed[section.deepest]),
      ]
    : corners
  const [left, right] = [
    Math.min(...drawnAt.map(([x]) => x)),
    Math.max(...drawnAt.map(([x]) => x)),
  ]
  const [top, foot] = [
    Math.min(...drawnAt.map(([, y]) => y)),
    Math.max(...drawnAt.map(([, y]) => y)),
  ]

  return (
    <>
      {corners.length > 1 && (
        <div
          data-land-avoid
          aria-hidden
          className="pointer-events-none invisible absolute"
          style={{
            left: left - 20,
            top: top - 20,
            width: right - left + 40,
            height: foot - top + 60,
          }}
        />
      )}
      <svg
        className="pointer-events-none absolute inset-0 h-full w-full text-[11px] tabular-nums"
        aria-hidden
        data-testid="map-section"
      >
        {section ? (
          <SectionLines
            section={section}
            viewport={viewport}
            hover={hover}
            depthUnit={depthUnit}
          />
        ) : (
          (corners.length > 1 || (corners.length === 1 && pointer)) && (
            <polyline
              points={line(
                corners.length === 1 && pointer
                  ? [
                      corners[0],
                      viewport.project([pointer.lng, pointer.lat]) as [
                        number,
                        number,
                      ],
                    ]
                  : corners
              )}
              fill="none"
              stroke="#111"
              strokeWidth={2}
              strokeDasharray="6 5"
              style={{ filter: "drop-shadow(0 0 1.5px #fff)" }}
            />
          )
        )}
      </svg>
      {middles.map(({ index, corner }) => (
        <button
          key={`middle-${index}`}
          type="button"
          title="Drag to bend the line"
          aria-label={`Bend the line between corner ${index} and ${index + 1}`}
          className="absolute z-10 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 cursor-grab touch-none rounded-full border border-black/70 bg-white/80 before:absolute before:-inset-2 hover:bg-white"
          style={{ left: corner[0], top: corner[1] }}
          {...handle(index, corner, true)}
        />
      ))}
      {corners.map((corner, i) => {
        const name = letter(i, Math.max(2, corners.length))
        return (
          <button
            key={`corner-${i}`}
            type="button"
            title={
              name
                ? `${name}: drag to move this end`
                : "Drag to move this corner, double click to remove it"
            }
            aria-label={name ? `End ${name} of the line` : `Corner ${i + 1}`}
            data-testid={`section-handle-${i}`}
            className={`absolute z-20 -translate-x-1/2 -translate-y-1/2 cursor-grab touch-none rounded-full border-2 border-white bg-[#111] text-center font-semibold text-white shadow-[0_0_0_1px_rgba(0,0,0,.45),0_1px_3px_rgba(0,0,0,.4)] select-none ${name ? "h-[26px] w-[26px] text-[13px] leading-[22px]" : "h-4 w-4 before:absolute before:-inset-2"}`}
            style={{ left: corner[0], top: corner[1] }}
            onDoubleClick={() =>
              !name && onPoints(points.filter((_, j) => j !== i))
            }
            {...handle(i, corner, false)}
          >
            {name}
          </button>
        )
      })}
    </>
  )
}

/** The ticks that have room between two heights, the deepest first */
function apart<T extends { at: [number, number] }>(
  ticks: T[],
  top: number,
  foot: number
): T[] {
  const out: T[] = []
  for (const tick of [...ticks].reverse()) {
    const below = out.at(-1)?.at[1] ?? foot
    const y = tick.at[1]
    if (below - y >= MIN_TICK_PX && y - top >= MIN_TICK_PX) out.push(tick)
  }
  return out
}

function SectionLines({
  section,
  viewport,
  hover,
  depthUnit,
}: {
  section: DrawnSection
  viewport: Viewport
  hover: SectionHover | null
  depthUnit: ReturnType<typeof shownUnit>
}) {
  const stations = Array.from(section.km, (_, s) => s)
  const surface = stations.map((s) => at(viewport, section, s, 0))
  const floor = stations.map((s) => at(viewport, section, s, section.seabed[s]))
  const { deepest } = section
  const depth = section.seabed[deepest]
  const [x, top] = surface[deepest]
  const [footX, foot] = floor[deepest]
  const timesDeeper = Math.round(
    (-depthZ(depth, viewport.zoom) * depthScaleOf(section)) / depth
  )
  // The depths as they are, however much deeper the map draws them
  const ticks = apart(
    TICKS.map((value) => ({ value, metres: depthUnit.toMetric(value) }))
      .filter(({ metres }) => metres < depth)
      .map(({ value, metres }) => ({
        value,
        at: at(viewport, section, deepest, metres),
      })),
    top,
    foot
  )
  const isTall = foot - top > 1.5 * MIN_TICK_PX
  const marked = hover && hover.station < stations.length ? hover : null
  const markAt =
    marked && marked.layer !== null
      ? at(
          viewport,
          section,
          marked.station,
          section.depths[marked.station * SECTION_LAYERS + marked.layer]
        )
      : null
  return (
    <>
      <polyline
        points={line(floor)}
        fill="none"
        stroke="#fff"
        strokeWidth={3}
        opacity={0.7}
      />
      <polyline
        points={line(floor)}
        fill="none"
        stroke="#2f2b26"
        strokeWidth={1.5}
      />
      <polyline
        points={line(surface)}
        fill="none"
        stroke="#fff"
        strokeWidth={4}
        opacity={0.8}
      />
      <polyline
        points={line(surface)}
        fill="none"
        stroke="#111"
        strokeWidth={2}
      />
      <line
        x1={x}
        x2={footX}
        y1={top}
        y2={foot}
        stroke="#111"
        strokeWidth={1}
      />
      {ticks.map(({ value, at: [tickX, y] }) => (
        <g key={value} transform={`translate(${tickX},${y})`}>
          <line x1={-4} x2={4} stroke="#111" strokeWidth={1} />
          <text x={8} dy="0.32em" fill="#111" {...HALO}>
            {value.toLocaleString("en-US")}
          </text>
        </g>
      ))}
      <text
        x={footX + (isTall ? 8 : 0)}
        y={foot + 14}
        fill="#111"
        fontWeight={600}
        data-testid="section-deepest"
        {...HALO}
      >
        {depthUnit.text(depth, 0)} deep
        <tspan x={footX + (isTall ? 8 : 0)} dy="1.25em" fontWeight={400}>
          drawn {timesDeeper} times deeper
        </tspan>
      </text>
      {marked && (
        <>
          <line
            x1={surface[marked.station][0]}
            y1={surface[marked.station][1]}
            x2={floor[marked.station][0]}
            y2={floor[marked.station][1]}
            stroke="#000"
            strokeWidth={4}
            opacity={0.45}
          />
          <line
            x1={surface[marked.station][0]}
            y1={surface[marked.station][1]}
            x2={floor[marked.station][0]}
            y2={floor[marked.station][1]}
            stroke="#fff"
            strokeWidth={1.5}
          />
          <circle
            cx={(markAt ?? surface[marked.station])[0]}
            cy={(markAt ?? surface[marked.station])[1]}
            r={4.5}
            fill="#fff"
            stroke="#000"
            strokeWidth={1.5}
          />
        </>
      )}
    </>
  )
}
