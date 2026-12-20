"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { scaleLinear } from "d3"

import { formatDayOfYear, MONTH_STARTS, trendAt } from "@/lib/ocean/bloom"
import type { BloomTrend } from "@/lib/ocean/types"

const MARGIN = { top: 10, right: 14, bottom: 24, left: 52 }

/**
 * Bloom start by year for one region: the median of its cells as dots, the
 * middle half of the cells as a band, and the least-squares trend through
 * the medians as a dashed line. Clicking (or the arrow keys while focused)
 * chooses a year, so the chart doubles as the year control.
 */
export default function TrendChart({
  years,
  median,
  q25,
  q75,
  trend,
  selectedIndex,
  onSelectIndex,
  height = 240,
  label,
}: {
  years: number[]
  /** day of year; null where no cell has a start */
  median: (number | null)[]
  q25: (number | null)[]
  q75: (number | null)[]
  trend: BloomTrend
  selectedIndex: number
  onSelectIndex: (index: number) => void
  height?: number
  label: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [hover, setHover] = useState<number | null>(null)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const ro = new ResizeObserver(([entry]) =>
      setWidth(entry.contentRect.width)
    )
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const last = years.length - 1
  const x = useMemo(
    () =>
      scaleLinear()
        .domain([years[0] - 0.4, years[last] + 0.4])
        .range([MARGIN.left, Math.max(MARGIN.left + 1, width - MARGIN.right)]),
    [years, last, width]
  )

  const { y, ticks } = useMemo(() => {
    const all = [...q25, ...q75, ...median].filter(
      (v): v is number => v !== null
    )
    let lo = all.length ? Math.min(...all) : 60
    let hi = all.length ? Math.max(...all) : 120
    lo = Math.floor(lo - 4)
    hi = Math.ceil(hi + 4)
    // Ticks on the 1st (and, over a short span, the 15th) of each month
    const candidates = MONTH_STARTS.flatMap((d) =>
      hi - lo > 75 ? [d] : [d, d + 14]
    )
    return {
      y: scaleLinear()
        .domain([lo, hi])
        .range([height - MARGIN.bottom, MARGIN.top]),
      ticks: candidates.filter((d) => d >= lo && d <= hi),
    }
  }, [median, q25, q75, height])

  const band = useMemo(() => {
    const idx = years.map((_, i) => i).filter((i) => q25[i] !== null)
    if (idx.length < 2) return ""
    const top = idx.map((i) => `${x(years[i])},${y(q75[i]!)}`)
    const bottom = idx.reverse().map((i) => `${x(years[i])},${y(q25[i]!)}`)
    return `M${[...top, ...bottom].join("L")}Z`
  }, [years, q25, q75, x, y])

  const line = years
    .map((_, i) => i)
    .filter((i) => median[i] !== null)
    .map((i) => `${x(years[i])},${y(median[i]!)}`)
    .join("L")

  const indexAt = (clientX: number, el: Element) => {
    const year = x.invert(clientX - el.getBoundingClientRect().left)
    return Math.min(last, Math.max(0, Math.round(year - years[0])))
  }

  const hasTrend = trend.slope !== null
  const shown = hover

  return (
    <div className="not-prose">
      <div className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-neutral-600 dark:text-neutral-400">
        <span className="inline-flex items-center gap-1">
          <svg width="16" height="10" aria-hidden>
            <line
              x1="0"
              x2="16"
              y1="5"
              y2="5"
              stroke="var(--pin-0)"
              strokeWidth="2"
            />
            <circle cx="8" cy="5" r="3" fill="var(--pin-0)" />
          </svg>
          Median of the region&rsquo;s cells
        </span>
        <span className="inline-flex items-center gap-1">
          <svg width="16" height="10" aria-hidden>
            <rect width="16" height="10" fill="var(--pin-0)" opacity="0.22" />
          </svg>
          Middle half of the cells
        </span>
        {hasTrend && (
          <span className="inline-flex items-center gap-1">
            <svg width="16" height="10" aria-hidden>
              <line
                x1="0"
                x2="16"
                y1="5"
                y2="5"
                stroke="var(--area-line)"
                strokeWidth="2"
                strokeDasharray="4 3"
              />
            </svg>
            Trend (least squares)
          </span>
        )}
      </div>
      <div ref={ref} className="relative w-full">
        {width > 0 && (
          <svg
            width={width}
            height={height}
            role="img"
            aria-label={label}
            tabIndex={0}
            data-testid="trend-chart"
            className="block cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
            onPointerMove={(e) => setHover(indexAt(e.clientX, e.currentTarget))}
            onPointerLeave={() => setHover(null)}
            onClick={(e) => onSelectIndex(indexAt(e.clientX, e.currentTarget))}
            onKeyDown={(e) => {
              if (e.key === "ArrowRight")
                onSelectIndex(Math.min(last, selectedIndex + 1))
              else if (e.key === "ArrowLeft")
                onSelectIndex(Math.max(0, selectedIndex - 1))
              else return
              e.preventDefault()
            }}
          >
            {ticks.map((t) => (
              <g key={t}>
                <line
                  x1={MARGIN.left}
                  x2={width - MARGIN.right}
                  y1={y(t)}
                  y2={y(t)}
                  className="stroke-[#e7e7e7] dark:stroke-[#303030]"
                />
                <text
                  x={MARGIN.left - 6}
                  y={y(t)}
                  dy="0.32em"
                  textAnchor="end"
                  className="fill-[#666666] text-[10px] tabular-nums dark:fill-[#9c9c9c]"
                >
                  {formatDayOfYear(t, 2001, true)}
                </text>
              </g>
            ))}
            {years.map(
              (year, i) =>
                // every year when there is room, otherwise every other one
                (width > 420 || i % 2 === 0) && (
                  <text
                    key={year}
                    x={x(year)}
                    y={height - 6}
                    textAnchor="middle"
                    className={
                      i === selectedIndex
                        ? "fill-[#191919] text-[10px] font-semibold dark:fill-[#efefef]"
                        : "fill-[#666666] text-[10px] dark:fill-[#9c9c9c]"
                    }
                  >
                    {year}
                  </text>
                )
            )}
            {/* the chosen year */}
            <line
              x1={x(years[selectedIndex])}
              x2={x(years[selectedIndex])}
              y1={MARGIN.top}
              y2={height - MARGIN.bottom}
              className="stroke-[#191919] dark:stroke-[#efefef]"
              strokeWidth={1.5}
            />
            <path d={band} fill="var(--pin-0)" opacity={0.22} />
            {hasTrend && (
              <line
                x1={x(years[0])}
                x2={x(years[last])}
                y1={y(trendAt(trend, years[0]))}
                y2={y(trendAt(trend, years[last]))}
                stroke="var(--area-line)"
                strokeWidth={2}
                strokeDasharray="5 4"
              />
            )}
            {line && (
              <path
                d={`M${line}`}
                fill="none"
                stroke="var(--pin-0)"
                strokeWidth={1.5}
                strokeLinejoin="round"
              />
            )}
            {years.map(
              (year, i) =>
                median[i] !== null && (
                  <circle
                    key={year}
                    cx={x(year)}
                    cy={y(median[i]!)}
                    r={i === selectedIndex ? 6 : 4}
                    fill="var(--pin-0)"
                    strokeWidth={2}
                    className="stroke-white dark:stroke-[#191919]"
                  />
                )
            )}
            {shown !== null && shown !== selectedIndex && (
              <line
                pointerEvents="none"
                x1={x(years[shown])}
                x2={x(years[shown])}
                y1={MARGIN.top}
                y2={height - MARGIN.bottom}
                className="stroke-[#666666] dark:stroke-[#9c9c9c]"
                strokeDasharray="2 2"
              />
            )}
          </svg>
        )}
        {shown !== null && width > 0 && (
          <div
            className="pointer-events-none absolute top-1 z-10 rounded border border-black/10 bg-white/95 px-2 py-1 text-xs shadow-sm dark:border-white/10 dark:bg-[#191919]/95"
            style={
              x(years[shown]) > width / 2
                ? { right: width - x(years[shown]) + 8 }
                : { left: x(years[shown]) + 8 }
            }
          >
            <div className="font-medium text-[#191919] dark:text-[#efefef]">
              {years[shown]}
            </div>
            <div className="text-[#666666] dark:text-[#9c9c9c]">
              {median[shown] === null ? (
                "No bloom start found"
              ) : (
                <>
                  Median{" "}
                  <span className="font-medium text-[#191919] dark:text-[#efefef]">
                    {formatDayOfYear(median[shown]!, years[shown], true)}
                  </span>
                  <br />
                  Middle half {formatDayOfYear(
                    q25[shown]!,
                    years[shown],
                    true
                  )}{" "}
                  to {formatDayOfYear(q75[shown]!, years[shown], true)}
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
