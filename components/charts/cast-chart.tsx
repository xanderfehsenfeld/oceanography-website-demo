"use client"

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { scaleLinear } from "d3"

import { ticksIn, type ShownUnit } from "@/lib/units"

/** The bottles of one cast: a point for each, in order of depth */
export interface ChartCast {
  id: string
  x: number[]
  y: number[]
}

/** Casts drawn alike; later groups are drawn over earlier ones */
export interface ChartGroup {
  id: string
  /** any CSS colour */
  color: string
  casts: ChartCast[]
  /** the line joining a cast's points, px; 0 for points only */
  lineWidth: number
  opacity: number
  /** size of each point, px; 0 marks only those a line cannot show */
  dot: number
  /** can be pointed at; context usually is not */
  interactive?: boolean
}

const MARGIN = { top: 6, right: 8, bottom: 20, left: 34 }
/** How near the pointer has to be to a bottle, px */
const REACH_PX = 24
/** The tooltip at its widest (max-w-52), with its gap and the page's margin */
const TIP_MAX_PX = 240

type Scale = (v: number) => number

/** All of a group's lines as one path: thousands of elements would crawl */
const linesPath = (casts: ChartCast[], x: Scale, y: Scale) => {
  let d = ""
  for (const cast of casts) {
    if (cast.x.length < 2) continue
    for (let i = 0; i < cast.x.length; i++)
      d += `${i ? "L" : "M"}${x(cast.x[i]).toFixed(1)},${y(cast.y[i]).toFixed(1)}`
  }
  return d
}

/** Zero-length strokes with round caps: a dot at every bottle, one path */
const dotsPath = (
  casts: ChartCast[],
  x: Scale,
  y: Scale,
  singlesOnly: boolean
) => {
  let d = ""
  for (const cast of casts) {
    if (singlesOnly && cast.x.length > 1) continue
    for (let i = 0; i < cast.x.length; i++)
      d += `M${x(cast.x[i]).toFixed(1)},${y(cast.y[i]).toFixed(1)}h0`
  }
  return d
}

/**
 * What bottles measured, with the bottles of a cast kept together: against
 * depth (lines, the surface at the top) or against another value for the
 * same bottle (points and the line where the two are equal). Pointing near a
 * bottle reports its cast (`onHover`), so a page can highlight the same cast
 * in several charts and on its map.
 */
function CastChart({
  title,
  unit,
  xRange,
  yRange,
  yUnit,
  yLabel,
  equalLine = false,
  groups,
  highlight,
  compareWith,
  highlightColor,
  onHover,
  onSelect,
  formatPoint,
  describe,
  emptyNote,
  footer,
  height = 210,
}: {
  title: string
  /** what the horizontal axis is in; every value here is metric */
  unit: ShownUnit
  xRange: readonly [number, number]
  /** the values at the bottom and at the top */
  yRange: readonly [number, number]
  /** the same up the vertical axis: named at its 0 when it is another unit */
  yUnit: ShownUnit
  /** what is up the vertical axis, for the chart's description */
  yLabel: string
  /** draw the line on which both axes have the same value */
  equalLine?: boolean
  groups: ChartGroup[]
  /** the id of the cast to draw on top of everything */
  highlight: string | null
  /** drawn dashed with the highlighted cast, such as the model's values */
  compareWith?: ChartCast | null
  highlightColor: string
  onHover: (id: string | null) => void
  onSelect: (id: string | null) => void
  /** the point under the pointer, for the tooltip */
  formatPoint: (cast: ChartCast, index: number) => ReactNode
  /** more about a cast, for the tooltip */
  describe: (id: string) => ReactNode
  /** shown when there is nothing to point at */
  emptyNote: string
  footer?: ReactNode
  height?: number
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) =>
      setWidth(entry.contentRect.width)
    )
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const [lo, hi] = xRange
  const [bottom, top] = yRange
  const x = useMemo(
    () =>
      scaleLinear()
        .domain([lo, hi])
        .range([MARGIN.left, Math.max(MARGIN.left + 1, width - MARGIN.right)]),
    [lo, hi, width]
  )
  const y = useMemo(
    () =>
      scaleLinear()
        .domain([bottom, top])
        .range([height - MARGIN.bottom, MARGIN.top]),
    [bottom, top, height]
  )

  const [near, setNear] = useState<{ cast: ChartCast; index: number } | null>(
    null
  )
  /** the tooltip is left of its point: no room before the window's edge */
  const [tipLeft, setTipLeft] = useState(false)

  const nearestTo = (px: number, py: number) => {
    let best: typeof near = null
    let distance = REACH_PX ** 2
    const floor = height - MARGIN.bottom + 1
    for (const group of groups) {
      if (!group.interactive) continue
      for (const cast of group.casts)
        for (let i = 0; i < cast.x.length; i++) {
          const cy = y(cast.y[i])
          // below the bottom of the chart: not drawn
          if (cy > floor) continue
          const d = (x(cast.x[i]) - px) ** 2 + (cy - py) ** 2
          if (d <= distance) {
            distance = d
            best = { cast, index: i }
          }
        }
    }
    return best
  }

  // The values have changed under a still pointer when the cast it was on is
  // no longer among them
  const highlighted = useMemo(() => {
    if (!highlight) return null
    for (const group of groups) {
      const found = group.casts.find((c) => c.id === highlight)
      if (found) return found
    }
    return null
  }, [groups, highlight])
  const tip = near && highlighted?.id === near.cast.id ? near : null
  const tipX = tip ? x(tip.cast.x[tip.index]) : 0
  const tipY = tip ? y(tip.cast.y[tip.index]) : 0

  const joined = groups.some((g) => g.lineWidth > 0)
  const count = groups.reduce(
    (n, g) => n + (g.interactive ? g.casts.length : 0),
    0
  )
  const clipId = useId()

  return (
    <figure className="not-prose m-0 min-w-0" data-testid="cast-chart">
      <figcaption className="mb-0.5 truncate text-xs font-medium">
        {title}{" "}
        <span className="font-normal text-muted-foreground">{unit.name}</span>
      </figcaption>
      <div ref={ref} className="relative w-full" style={{ height }}>
        {width > 0 && (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={`${title} (${unit.name}) against ${yLabel}, ${count} casts`}
            className="block cursor-crosshair touch-pan-y"
            onPointerMove={(e) => {
              const box = e.currentTarget.getBoundingClientRect()
              const next = nearestTo(e.clientX - box.left, e.clientY - box.top)
              setNear(next)
              setTipLeft(
                e.clientX > window.innerWidth / 2 &&
                  e.clientX + TIP_MAX_PX > window.innerWidth
              )
              onHover(next?.cast.id ?? null)
            }}
            onPointerLeave={() => {
              setNear(null)
              onHover(null)
            }}
            onClick={() => onSelect(near?.cast.id ?? null)}
          >
            <clipPath id={clipId}>
              <rect
                x={MARGIN.left - 4}
                y={MARGIN.top - 6}
                width={Math.max(0, width - MARGIN.left - MARGIN.right + 8)}
                height={height - MARGIN.top - MARGIN.bottom + 6}
              />
            </clipPath>
            {ticksIn(yUnit, bottom, top, 4).map(({ at, value }) => (
              <g key={value}>
                <line
                  x1={MARGIN.left}
                  x2={width - MARGIN.right}
                  y1={y(at)}
                  y2={y(at)}
                  className="stroke-foreground/10"
                />
                <text
                  x={MARGIN.left - 5}
                  y={y(at)}
                  dy="0.32em"
                  textAnchor="end"
                  className="fill-muted-foreground text-[10px] tabular-nums"
                >
                  {value}
                  {value === 0 && yUnit !== unit && ` ${yUnit.name}`}
                </text>
              </g>
            ))}
            {ticksIn(unit, lo, hi, Math.max(2, Math.floor(width / 55))).map(
              ({ at, value }) => (
                <text
                  key={value}
                  x={x(at)}
                  y={height - 5}
                  textAnchor="middle"
                  className="fill-muted-foreground text-[10px] tabular-nums"
                >
                  {value}
                </text>
              )
            )}
            <g clipPath={`url(#${clipId})`}>
              {equalLine && (
                <line
                  x1={x(Math.max(lo, bottom))}
                  y1={y(Math.max(lo, bottom))}
                  x2={x(Math.min(hi, top))}
                  y2={y(Math.min(hi, top))}
                  className="stroke-foreground/60"
                  strokeWidth={1}
                />
              )}
              {groups.map((group) => (
                <GroupPaths key={group.id} group={group} x={x} y={y} />
              ))}
              {highlighted && (
                <g
                  style={{ stroke: highlightColor }}
                  fill="none"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  data-testid="cast-highlight"
                >
                  {joined && (
                    <>
                      <path
                        d={linesPath([highlighted], x, y)}
                        className="stroke-background"
                        strokeWidth={6}
                      />
                      <path
                        d={linesPath([highlighted], x, y)}
                        strokeWidth={2.5}
                      />
                    </>
                  )}
                  {compareWith && (
                    <>
                      <path
                        d={linesPath([compareWith], x, y)}
                        className="stroke-background"
                        strokeWidth={5}
                      />
                      <path
                        d={linesPath([compareWith], x, y)}
                        strokeWidth={2}
                        strokeDasharray="4 4"
                        data-testid="compare-line"
                      />
                      <path
                        d={dotsPath([compareWith], x, y, true)}
                        strokeWidth={5}
                      />
                    </>
                  )}
                  <path
                    d={dotsPath([highlighted], x, y, false)}
                    strokeWidth={7}
                  />
                </g>
              )}
            </g>
            {count === 0 && (
              <text
                x={(MARGIN.left + width) / 2}
                y={height / 2}
                textAnchor="middle"
                className="fill-muted-foreground text-xs"
              >
                {emptyNote}
              </text>
            )}
          </svg>
        )}
        {tip && (
          <div
            role="status"
            className="pointer-events-none absolute z-10 w-max max-w-52 rounded border bg-popover px-2 py-1 text-xs leading-snug text-popover-foreground shadow-md"
            style={{
              ...(tipLeft ? { right: width - tipX + 10 } : { left: tipX + 10 }),
              ...(tipY > height / 2
                ? { bottom: height - tipY + 6 }
                : { top: tipY + 6 }),
            }}
          >
            {formatPoint(tip.cast, tip.index)}
            <br />
            {describe(tip.cast.id)}
          </div>
        )}
      </div>
      {footer}
    </figure>
  )
}

function GroupPaths({
  group: { casts, color, lineWidth, opacity, dot },
  x,
  y,
}: {
  group: ChartGroup
  x: Scale
  y: Scale
}) {
  return (
    <g
      style={{ stroke: color }}
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      opacity={opacity}
    >
      {lineWidth > 0 && (
        <path d={linesPath(casts, x, y)} strokeWidth={lineWidth} />
      )}
      <path d={dotsPath(casts, x, y, dot === 0)} strokeWidth={dot || 3} />
    </g>
  )
}

export default CastChart
