"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { line, scaleLinear, scaleUtc } from "d3"

import type { ShownUnit } from "@/lib/units"

export interface ChartSeries {
  id: string
  label: string
  /** any CSS colour, e.g. "var(--pin-0)" */
  color: string
  values: ArrayLike<number>
  dashed?: boolean
  /** line width in px (default 2); thin lines for context, thick for the subject */
  width?: number
  /** leave out of the legend above the chart (still in the tooltip) */
  hideFromLegend?: boolean
}

/** A labelled vertical line at one time, such as a detected date. */
export interface ChartMarker {
  index: number
  label: string
  color: string
  dashed?: boolean
}

const MARGIN = { top: 10, right: 12, bottom: 24, left: 44 }

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null)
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
  return [ref, width] as const
}

const nearest = (times: number[], t: number, i0: number, i1: number) => {
  let lo = i0
  let hi = i1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (times[mid] <= t) lo = mid
    else hi = mid
  }
  return t - times[lo] <= times[hi] - t ? lo : hi
}

/**
 * Line chart over time with a crosshair tooltip. Clicking (or the arrow keys
 * while focused) chooses a time, so the chart doubles as a time control.
 */
export default function TimeSeriesChart({
  times,
  series,
  unit,
  range,
  selectedIndex,
  onSelectIndex,
  formatValue,
  formatTime,
  formatTick,
  baseline,
  markers,
  height = 200,
  label,
  csvName,
}: {
  /** UTC milliseconds for each index */
  times: number[]
  /** in metric units, as the CSV has them */
  series: ChartSeries[]
  /** what the axis and the tooltip are in */
  unit: ShownUnit
  /** inclusive index window to show; defaults to everything */
  range?: [number, number]
  selectedIndex: number
  onSelectIndex?: (index: number) => void
  /** writes a value that is in the unit shown */
  formatValue: (shown: number) => string
  formatTime: (t: number) => string
  /** x-axis tick labels; defaults to d3's date format for the tick spacing */
  formatTick?: (t: Date) => string
  /** draw a reference line at this value (e.g. 0 for anomalies) */
  baseline?: number
  /** vertical lines with a label at the top, drawn over the series */
  markers?: ChartMarker[]
  height?: number
  label: string
  csvName?: string
}) {
  const [containerRef, width] = useWidth<HTMLDivElement>()
  const [hover, setHover] = useState<number | null>(null)
  const [i0, i1] = range ?? [0, times.length - 1]

  const x = scaleUtc()
    .domain([times[i0], times[i1]])
    .range([MARGIN.left, Math.max(MARGIN.left + 1, width - MARGIN.right)])

  const y = useMemo(() => {
    let lo = Infinity
    let hi = -Infinity
    for (const s of series) {
      for (let i = i0; i <= i1; i++) {
        const v = s.values[i]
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
    if (lo === hi) [lo, hi] = [lo - 1, hi + 1]
    const scale = scaleLinear()
      .domain([unit.toShown(lo), unit.toShown(hi)])
      .nice(5)
      .range([height - MARGIN.bottom, MARGIN.top])
    return {
      /** where a metric value is, px */
      at: (metric: number) => scale(unit.toShown(metric)),
      ticks: scale.ticks(5).map((value) => ({ value, y: scale(value) })),
    }
  }, [series, unit, i0, i1, baseline, height])

  const paths = useMemo(() => {
    const step = Math.max(1, Math.floor((i1 - i0) / Math.max(1, width)))
    return series.map((s) => {
      const idx: number[] = []
      for (let i = i0; i <= i1; i += step) idx.push(i)
      if (idx[idx.length - 1] !== i1) idx.push(i1)
      const d = line<number>()
        .defined((i) => s.values[i] === s.values[i])
        .x((i) => x(times[i]))
        .y((i) => y.at(s.values[i]))(idx)
      return { ...s, d: d ?? "" }
    })
  }, [series, i0, i1, x, y, times, width])

  const xTicks = x.ticks(Math.max(2, Math.floor(width / 90)))
  const xFormat =
    formatTick ?? x.tickFormat(Math.max(2, Math.floor(width / 90)))

  const indexAt = (clientX: number, el: Element) => {
    const px = clientX - el.getBoundingClientRect().left
    return nearest(times, x.invert(px).getTime(), i0, i1)
  }

  const shown = hover
  const legend = series.filter((s) => !s.hideFromLegend)
  const inView = selectedIndex >= i0 && selectedIndex <= i1

  const downloadCsv = () => {
    const header = [
      "time",
      // The file's units do not follow the reader's, so it says which
      ...series.map((s) => {
        const name = unit.metric ? `${s.label} (${unit.metric})` : s.label
        return `"${name.replace(/"/g, "'")}"`
      }),
    ]
    const rows = [header.join(",")]
    for (let i = i0; i <= i1; i += 1) {
      rows.push(
        [
          new Date(times[i]).toISOString().slice(0, 10),
          ...series.map((s) => {
            const v = s.values[i]
            return v === v ? String(Math.round(v * 1000) / 1000) : ""
          }),
        ].join(",")
      )
    }
    const url = URL.createObjectURL(
      new Blob([rows.join("\n")], { type: "text/csv" })
    )
    const a = document.createElement("a")
    a.href = url
    a.download = `${csvName ?? "series"}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="not-prose">
      <div className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-neutral-600 dark:text-neutral-400">
        {legend.length > 1 &&
          legend.map((s) => (
            <span key={s.id} className="inline-flex items-center gap-1">
              <svg width="16" height="8" aria-hidden>
                <line
                  x1="0"
                  x2="16"
                  y1="4"
                  y2="4"
                  stroke={s.color}
                  strokeWidth="2"
                  strokeDasharray={s.dashed ? "4 3" : undefined}
                />
              </svg>
              {s.label}
            </span>
          ))}
        {csvName && (
          <button
            type="button"
            onClick={downloadCsv}
            className="ml-auto cursor-pointer underline decoration-dotted hover:text-neutral-900 dark:hover:text-neutral-100"
          >
            Download CSV
          </button>
        )}
      </div>
      <div ref={containerRef} className="relative w-full">
        {width > 0 && (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={label}
            tabIndex={onSelectIndex ? 0 : undefined}
            className="block cursor-crosshair outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
            onPointerMove={(e) => setHover(indexAt(e.clientX, e.currentTarget))}
            onPointerLeave={() => setHover(null)}
            onClick={(e) =>
              onSelectIndex?.(indexAt(e.clientX, e.currentTarget))
            }
            onKeyDown={(e) => {
              if (!onSelectIndex) return
              const step = e.shiftKey ? 10 : 1
              if (e.key === "ArrowRight")
                onSelectIndex(Math.min(times.length - 1, selectedIndex + step))
              else if (e.key === "ArrowLeft")
                onSelectIndex(Math.max(0, selectedIndex - step))
              else return
              e.preventDefault()
            }}
          >
            {y.ticks.map((t) => (
              <g key={t.value}>
                <line
                  x1={MARGIN.left}
                  x2={width - MARGIN.right}
                  y1={t.y}
                  y2={t.y}
                  className="stroke-[#e7e7e7] dark:stroke-[#303030]"
                />
                <text
                  x={MARGIN.left - 6}
                  y={t.y}
                  dy="0.32em"
                  textAnchor="end"
                  className="fill-[#666666] text-[10px] tabular-nums dark:fill-[#9c9c9c]"
                >
                  {formatValue(t.value)}
                </text>
              </g>
            ))}
            {baseline !== undefined && (
              <line
                x1={MARGIN.left}
                x2={width - MARGIN.right}
                y1={y.at(baseline)}
                y2={y.at(baseline)}
                className="stroke-[#c2c2c2] dark:stroke-[#474747]"
              />
            )}
            {xTicks.map((t) => (
              <text
                key={t.getTime()}
                x={x(t)}
                y={height - 6}
                textAnchor="middle"
                className="fill-[#666666] text-[10px] dark:fill-[#9c9c9c]"
              >
                {xFormat(t)}
              </text>
            ))}
            {paths.map((p) => (
              <path
                key={p.id}
                d={p.d}
                fill="none"
                stroke={p.color}
                strokeWidth={p.width ?? 2}
                strokeLinejoin="round"
                strokeDasharray={p.dashed ? "4 3" : undefined}
              />
            ))}
            {markers?.map(
              (m, k) =>
                m.index >= i0 &&
                m.index <= i1 && (
                  <g key={`${m.index}-${m.label}`} data-testid="chart-marker">
                    <line
                      x1={x(times[m.index])}
                      x2={x(times[m.index])}
                      y1={MARGIN.top}
                      y2={height - MARGIN.bottom}
                      stroke={m.color}
                      strokeWidth={m.dashed ? 1.5 : 2}
                      strokeDasharray={m.dashed ? "3 3" : undefined}
                    />
                    <text
                      x={x(times[m.index])}
                      y={MARGIN.top + 9 + k * 12}
                      dx={x(times[m.index]) > width / 2 ? -5 : 5}
                      textAnchor={
                        x(times[m.index]) > width / 2 ? "end" : "start"
                      }
                      className="fill-[#191919] stroke-white text-[10px] font-medium [paint-order:stroke] dark:fill-[#efefef] dark:stroke-[#191919]"
                      strokeWidth={3}
                    >
                      {m.label}
                    </text>
                  </g>
                )
            )}
            {inView && (
              <line
                x1={x(times[selectedIndex])}
                x2={x(times[selectedIndex])}
                y1={MARGIN.top}
                y2={height - MARGIN.bottom}
                className="stroke-[#191919] dark:stroke-[#efefef]"
                strokeWidth={1.5}
              />
            )}
            {shown !== null && (
              <g pointerEvents="none">
                <line
                  x1={x(times[shown])}
                  x2={x(times[shown])}
                  y1={MARGIN.top}
                  y2={height - MARGIN.bottom}
                  className="stroke-[#666666] dark:stroke-[#9c9c9c]"
                  strokeDasharray="2 2"
                />
                {series.map((s) =>
                  s.values[shown] === s.values[shown] ? (
                    <circle
                      key={s.id}
                      cx={x(times[shown])}
                      cy={y.at(s.values[shown])}
                      r={4}
                      fill={s.color}
                      strokeWidth={2}
                      className="stroke-white dark:stroke-[#191919]"
                    />
                  ) : null
                )}
              </g>
            )}
          </svg>
        )}
        {shown !== null && width > 0 && (
          <div
            className="pointer-events-none absolute top-1 z-10 rounded border border-black/10 bg-white/95 px-2 py-1 text-xs shadow-sm dark:border-white/10 dark:bg-[#191919]/95"
            style={
              x(times[shown]) > width / 2
                ? { right: width - x(times[shown]) + 8 }
                : { left: x(times[shown]) + 8 }
            }
          >
            <div className="font-medium text-[#191919] dark:text-[#efefef]">
              {formatTime(times[shown])}
            </div>
            {series.map((s) => (
              <div
                key={s.id}
                className="flex items-center gap-1.5 text-[#666666] dark:text-[#9c9c9c]"
              >
                <span
                  className="inline-block h-2 w-2 rounded-full"
                  style={{ background: s.color }}
                />
                <span>{s.label}</span>
                <span className="ml-auto pl-2 font-medium text-[#191919] tabular-nums dark:text-[#efefef]">
                  {s.values[shown] === s.values[shown]
                    ? formatValue(unit.toShown(s.values[shown]))
                    : "–"}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
