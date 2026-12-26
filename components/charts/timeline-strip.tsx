"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { area, line, scaleLinear, scaleUtc } from "d3"

const HEIGHT = 62
const PLOT_TOP = 4
/** Under the plot, for the labels */
const LABELS = 18
/** Width of the handles of a clip */
const HANDLE = 12
/** About half the width of a label along the bottom (10 px type) */
const halfOf = (label: string) => label.length * 3.1
const SEASONS = ["Winter", "Spring", "Summer", "Fall"]

/**
 * A slim time strip for the map's control panel (colours from the map-panel tokens), modelled on
 * the context panels in the LiveOcean forecast movies: the series is drawn
 * across the whole strip, the part already played is shaded, and a dot
 * rides the line at the current time. Drag or use the arrow keys to move
 * through time.
 */
export default function TimelineStrip({
  times,
  values,
  range,
  selectedIndex,
  onSelectIndex,
  baseline,
  seasons = false,
  label,
  formatValue,
  formatTime,
  marker,
  bands,
  clip,
  ticks: givenTicks,
  minSpan,
  fill: fillParent = false,
}: {
  /** UTC milliseconds for each index */
  times: number[]
  /** the series to draw; may be missing while it loads */
  values?: ArrayLike<number>
  /** inclusive index window to show; defaults to everything */
  range?: [number, number]
  selectedIndex: number
  onSelectIndex: (index: number) => void
  /** fill warm above and cool below this value (e.g. 0 for anomalies) */
  baseline?: number
  /** label the seasons along the bottom (for a one-year window) instead of dates */
  seasons?: boolean
  label: string
  formatValue: (v: number) => string
  formatTime: (t: number) => string
  /** a labelled line at one time, such as "Now" */
  marker?: { time: number; label: string }
  /** spans of time to shade, such as the nights: [start, end] in UTC ms */
  bands?: [number, number][]
  /**
   * Only these indices are played, with a handle at either end to make them
   * more or fewer. The rest is dimmed, and the time cannot be moved to it.
   */
  clip?: {
    from: number
    to: number
    /** a handle moves by this many indices at a time */
    step: number
    /** and leaves at least this many between the two */
    least: number
    /** told once a handle is let go of, not on its way */
    onChange: (from: number, to: number) => void
  }
  /** labels along the bottom, instead of the strip's own (which are UTC) */
  ticks?: { time: number; label: string }[]
  /**
   * The least range of values the strip's height spans, so a series that
   * hardly changes is drawn nearly flat rather than stretched to fill it
   */
  minSpan?: number
  /** grow to fill a flex column, rather than keep the strip's own height */
  fill?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [filled, setFilled] = useState(HEIGHT)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) => {
      setWidth(entry.contentRect.width)
      setFilled(entry.contentRect.height)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const height = fillParent ? Math.max(HEIGHT, filled) : HEIGHT
  const bottom = height - LABELS

  const [i0, i1] = range ?? [0, times.length - 1]
  const [dragged, setDragged] = useState<[number, number] | null>(null)
  const [c0, c1] = clip ? (dragged ?? [clip.from, clip.to]) : [i0, i1]
  const clamp = (i: number) => Math.min(c1, Math.max(c0, i))

  const x = scaleUtc()
    .domain([times[i0], times[i1]])
    .range([0, Math.max(1, width)])

  const { y, linePath, above, below } = useMemo(() => {
    let lo = Infinity
    let hi = -Infinity
    if (values) {
      for (let i = i0; i <= i1; i++) {
        const v = values[i]
        if (v === v) {
          if (v < lo) lo = v
          if (v > hi) hi = v
        }
      }
    }
    if (baseline !== undefined) {
      lo = Math.min(lo, baseline)
      hi = Math.max(hi, baseline)
    }
    if (!Number.isFinite(lo)) [lo, hi] = [0, 1]
    if (minSpan && hi - lo < minSpan) {
      const mid = (lo + hi) / 2
      ;[lo, hi] = [mid - minSpan / 2, mid + minSpan / 2]
    }
    if (lo === hi) [lo, hi] = [lo - 1, hi + 1]
    const y = scaleLinear().domain([lo, hi]).range([bottom, PLOT_TOP])
    if (!values) return { y, linePath: "", above: "", below: "" }

    const step = Math.max(1, Math.floor((i1 - i0) / Math.max(1, width)))
    const idx: number[] = []
    for (let i = i0; i <= i1; i += step) idx.push(i)
    if (idx[idx.length - 1] !== i1) idx.push(i1)
    const defined = (i: number) => values[i] === values[i]
    const px = (i: number) => x(times[i])
    const floor = baseline ?? lo
    const fill = (clip: (v: number) => number) =>
      area<number>()
        .defined(defined)
        .x(px)
        .y0(y(floor))
        .y1((i) => y(clip(values[i])))(idx) ?? ""
    return {
      y,
      linePath:
        line<number>()
          .defined(defined)
          .x(px)
          .y((i) => y(values[i]))(idx) ?? "",
      above: fill((v) => Math.max(v, floor)),
      below: baseline === undefined ? "" : fill((v) => Math.min(v, floor)),
    }
  }, [values, i0, i1, baseline, width, bottom, x, times, minSpan])

  const nearestTo = (px: number) => {
    const t = x.invert(px).getTime()
    // times are evenly spaced within a window
    const f = (t - times[i0]) / (times[i1] - times[i0] || 1)
    return Math.min(i1, Math.max(i0, Math.round(i0 + f * (i1 - i0))))
  }
  const indexAt = (clientX: number) => {
    const el = ref.current
    if (!el || !width) return selectedIndex
    return clamp(nearestTo(clientX - el.getBoundingClientRect().left))
  }

  const shown = clamp(selectedIndex)
  const nowX = x(times[shown])
  const nowValue = values?.[shown]
  const hasNow = nowValue !== undefined && nowValue === nowValue

  const autoTicks = x.ticks(Math.max(2, Math.floor(width / 70)))
  const autoFormat = x.tickFormat(Math.max(2, Math.floor(width / 70)))
  const ticks = seasons
    ? []
    : (givenTicks ??
      autoTicks.map((t) => ({ time: t.getTime(), label: autoFormat(t) })))
  const markerX =
    marker && marker.time >= times[i0] && marker.time <= times[i1]
      ? x(marker.time)
      : null
  // Dec-Feb is winter, so a calendar year starts and ends in it
  const month = new Date(times[shown]).getUTCMonth()
  const season = Math.floor(((month + 1) % 12) / 3)

  const strip = (
    <div
      ref={ref}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={c0}
      aria-valuemax={c1}
      aria-valuenow={shown}
      aria-valuetext={
        formatTime(times[shown]) + (hasNow ? `, ${formatValue(nowValue)}` : "")
      }
      data-testid="timeline-strip"
      className="relative w-full cursor-ew-resize touch-none rounded-sm outline-none select-none focus-visible:ring-2 focus-visible:ring-sky-400"
      style={fillParent ? { flex: 1, minHeight: HEIGHT } : { height: HEIGHT }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        onSelectIndex(indexAt(e.clientX))
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId))
          onSelectIndex(indexAt(e.clientX))
      }}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 7 : 1
        if (e.key === "ArrowRight" || e.key === "ArrowUp")
          onSelectIndex(clamp(selectedIndex + step))
        else if (e.key === "ArrowLeft" || e.key === "ArrowDown")
          onSelectIndex(clamp(selectedIndex - step))
        else if (e.key === "Home") onSelectIndex(c0)
        else if (e.key === "End") onSelectIndex(c1)
        else return
        e.preventDefault()
      }}
    >
      {width > 0 && (
        <svg
          width={width}
          height={height}
          aria-hidden
          // Out of the flow, so its height does not hold the strip's up
          className={fillParent ? "absolute inset-0" : "block"}
        >
          {bands?.map(([a, b]) => {
            const x0 = Math.max(0, x(a))
            const x1 = Math.min(width, x(b))
            return x1 > x0 ? (
              <rect
                key={a}
                x={x0}
                y={0}
                width={x1 - x0}
                height={bottom + 2}
                className="fill-map-panel-foreground/[0.07]"
              />
            ) : null
          })}
          {/* the part of the window already played */}
          <rect
            x={x(times[c0])}
            y={0}
            width={Math.max(0, nowX - x(times[c0]))}
            height={bottom + 2}
            className="fill-map-panel-foreground/10"
          />
          {baseline !== undefined ? (
            <>
              <path d={above} className="fill-[#eb6263]/80" />
              <path d={below} className="fill-[#338ced]/80" />
              <line
                x1={0}
                x2={width}
                y1={y(baseline)}
                y2={y(baseline)}
                className="stroke-map-panel-foreground/50"
              />
            </>
          ) : (
            <path d={above} className="fill-map-panel-foreground/15" />
          )}
          <path
            d={linePath}
            fill="none"
            className="stroke-map-panel-foreground/80"
            strokeWidth={1.25}
            strokeLinejoin="round"
          />
          {clip && (
            <>
              {[
                [0, x(times[c0])],
                [x(times[c1]), width],
              ].map(([x0, x1], i) => (
                <rect
                  key={i}
                  x={x0}
                  y={0}
                  width={Math.max(0, x1 - x0)}
                  height={bottom + 2}
                  className="fill-map-panel/70"
                />
              ))}
              <rect
                x={x(times[c0])}
                y={1}
                width={Math.max(0, x(times[c1]) - x(times[c0]))}
                height={bottom}
                fill="none"
                className="stroke-control-accent"
                strokeWidth={2}
              />
            </>
          )}
          <line
            x1={nowX}
            x2={nowX}
            y1={0}
            y2={bottom + 2}
            className="stroke-map-panel-foreground"
            strokeWidth={1.5}
          />
          {markerX !== null && marker && (
            <g>
              <line
                x1={markerX}
                x2={markerX}
                y1={0}
                y2={bottom + 2}
                className="stroke-sky-500"
                strokeWidth={1.5}
                strokeDasharray="3 2"
              />
              <text
                x={markerX + 3}
                y={9}
                textAnchor={markerX > width - 30 ? "end" : "start"}
                dx={markerX > width - 30 ? -6 : 0}
                className="fill-sky-600 text-[9px] font-semibold tracking-wide uppercase dark:fill-sky-400"
              >
                {marker.label}
              </text>
            </g>
          )}
          {hasNow && (
            <circle
              cx={nowX}
              cy={y(nowValue)}
              r={4.5}
              className="fill-map-panel-foreground stroke-map-panel"
              strokeWidth={1.5}
            />
          )}
          {seasons
            ? SEASONS.map((name, i) => {
                // Winter is labelled at the start of the year
                const t = Date.UTC(
                  new Date(times[shown]).getUTCFullYear(),
                  i === 0 ? 0 : i * 3 - 1,
                  i === 0 ? 31 : 15 + 30
                )
                const active = i === season
                return (
                  <text
                    key={name}
                    x={Math.min(width - 22, Math.max(22, x(t)))}
                    y={height - 4}
                    textAnchor="middle"
                    className={`text-[10px] tracking-wider uppercase ${
                      active
                        ? "fill-map-panel-foreground font-semibold"
                        : "fill-map-panel-foreground/55"
                    }`}
                  >
                    {name}
                  </text>
                )
              })
            : ticks.map((t) => (
                <text
                  key={t.time}
                  // A label at either end is kept inside the strip
                  x={Math.min(
                    width - halfOf(t.label),
                    Math.max(halfOf(t.label), x(t.time))
                  )}
                  y={height - 4}
                  textAnchor="middle"
                  className="fill-map-panel-foreground/65 text-[10px] tabular-nums"
                >
                  {t.label}
                </text>
              ))}
        </svg>
      )}
    </div>
  )
  /** Where a handle may go to, the other staying where it is */
  const movedTo = (isEnd: boolean, i: number): [number, number] => {
    if (!clip) return [c0, c1]
    const at = i0 + Math.round((i - i0) / clip.step) * clip.step
    return isEnd
      ? [c0, Math.min(i1, Math.max(c0 + clip.least, at))]
      : [Math.max(i0, Math.min(c1 - clip.least, at)), c1]
  }
  return (
    // Room at the ends for the handles, which are outside of what they hold.
    // Without a clip it is there too, but takes no part in the layout: the
    // strip must stay the same element, as its width is watched
    <div
      className={clip ? "relative" : "contents"}
      style={
        clip && {
          paddingInline: HANDLE,
          height: fillParent ? "100%" : undefined,
        }
      }
    >
      {strip}
      {clip &&
        width > 0 &&
        [false, true].map((isEnd) => {
          const at = isEnd ? c1 : c0
          return (
            <ClipHandle
              key={String(isEnd)}
              isEnd={isEnd}
              edge={x(times[at])}
              height={bottom + 2}
              value={at}
              min={isEnd ? c0 + clip.least : i0}
              max={isEnd ? i1 : c1 - clip.least}
              time={formatTime(times[at])}
              onDrag={(px) => setDragged(movedTo(isEnd, nearestTo(px)))}
              onLetGo={(isKept) => {
                if (isKept && dragged) clip.onChange(...dragged)
                setDragged(null)
              }}
              onStep={(by) =>
                clip.onChange(...movedTo(isEnd, at + by * clip.step))
              }
            />
          )
        })}
    </div>
  )
}

/** One end of the clip, to drag or to move with the arrow keys */
function ClipHandle({
  isEnd,
  edge,
  height,
  value,
  min,
  max,
  time,
  onDrag,
  onLetGo,
  onStep,
}: {
  isEnd: boolean
  /** Of the clip there, px from the start of the strip */
  edge: number
  height: number
  value: number
  min: number
  max: number
  time: string
  /** Told where its edge would be, px from the start of the strip */
  onDrag: (px: number) => void
  /** Not kept when the drag was broken off */
  onLetGo: (isKept: boolean) => void
  onStep: (by: number) => void
}) {
  /** From the pointer to where the strip counts from, px; null when not held */
  const [grip, setGrip] = useState<number | null>(null)
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={
        isEnd ? "End of the hours played" : "Start of the hours played"
      }
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={time}
      title={isEnd ? "Drag to change the end" : "Drag to change the start"}
      // Wider to the finger than it looks, away from the clip
      className={`absolute top-0 flex cursor-ew-resize touch-none items-center justify-center bg-control-accent outline-none select-none before:absolute before:inset-y-0 before:w-6 focus-visible:ring-2 focus-visible:ring-map-panel-foreground ${
        isEnd ? "rounded-r before:left-0" : "rounded-l before:right-0"
      }`}
      style={{ left: isEnd ? edge + HANDLE : edge, width: HANDLE, height }}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        setGrip(edge - e.clientX)
      }}
      onPointerMove={(e) => {
        if (grip !== null) onDrag(e.clientX + grip)
      }}
      onPointerUp={() => {
        setGrip(null)
        onLetGo(true)
      }}
      onPointerCancel={() => {
        setGrip(null)
        onLetGo(false)
      }}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight" || e.key === "ArrowUp") onStep(1)
        else if (e.key === "ArrowLeft" || e.key === "ArrowDown") onStep(-1)
        else return
        e.preventDefault()
      }}
    >
      <span aria-hidden className="h-4 w-0.5 rounded bg-white/90" />
      {grip !== null && (
        <span
          aria-hidden
          className={`pointer-events-none absolute top-0.5 rounded bg-map-panel px-1 text-[11px] font-semibold whitespace-nowrap text-map-panel-foreground shadow ${
            isEnd ? "right-full mr-1" : "left-full ml-1"
          }`}
        >
          {time}
        </span>
      )}
    </div>
  )
}
