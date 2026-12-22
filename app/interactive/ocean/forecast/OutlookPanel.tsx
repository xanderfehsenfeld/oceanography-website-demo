"use client"

import { useState } from "react"

import type { Ranked } from "@/lib/ocean/outlook"
import { cn } from "@/lib/utils"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"

import type { Blurb, Tone } from "./outlook-text"

const TONES: Record<Tone, string> = {
  typical: "bg-[#e6f4ea] text-[#1e6b34] dark:bg-[#183524] dark:text-[#9fdcb0]",
  high: "bg-[#fdf0e1] text-[#8a4a0b] dark:bg-[#3a2812] dark:text-[#f2c48d]",
  low: "bg-[#e3effb] text-[#1d4f85] dark:bg-[#15283d] dark:text-[#9cc7f2]",
  alert: "bg-[#fde4e1] text-[#9b2116] dark:bg-[#401a16] dark:text-[#f5a99f]",
  neutral: "bg-[#ececec] text-[#4d4d4d] dark:bg-[#2b2b2b] dark:text-[#bdbdbd]",
}

/**
 * Where the forecast sits in the record: the 10th-90th percentile band
 * (the usual), the middle half darker, the median, and a dot per forecast
 * day (filled for the day shown in the words).
 */
function RangeBar({ days, focus }: { days: (Ranked | null)[]; focus: number }) {
  const r = days[focus]
  if (!r) return null
  const values = days.filter((d): d is Ranked => d !== null).map((d) => d.value)
  const lo = Math.min(r.record[0], ...values)
  const hi = Math.max(r.record[1], ...values)
  const span = hi - lo || 1
  const x = (v: number) => `${((v - lo) / span) * 100}%`
  const width = (a: number, b: number) => `${((b - a) / span) * 100}%`
  return (
    <svg className="block h-4 w-full overflow-visible" aria-hidden="true">
      <line
        x1="0"
        x2="100%"
        y1="8"
        y2="8"
        className="stroke-[#d4d4d4] dark:stroke-[#4a4a4a]"
      />
      <rect
        x={x(r.usual[0])}
        width={width(r.usual[0], r.usual[4])}
        y="4"
        height="8"
        rx="2"
        className="fill-[#cfdce8] dark:fill-[#34465a]"
      />
      <rect
        x={x(r.usual[1])}
        width={width(r.usual[1], r.usual[3])}
        y="4"
        height="8"
        className="fill-[#9fb8d0] dark:fill-[#4f6a87]"
      />
      <line
        x1={x(r.usual[2])}
        x2={x(r.usual[2])}
        y1="2"
        y2="14"
        className="stroke-[#33475b] dark:stroke-[#c9d7e6]"
        strokeWidth="1.5"
      />
      {days.map((d, i) =>
        d ? (
          <circle
            key={i}
            cx={x(d.value)}
            cy="8"
            r={i === focus ? 4 : 2.5}
            className={cn(
              "stroke-[#111111] dark:stroke-white",
              i === focus
                ? "fill-[#111111] dark:fill-white"
                : "fill-transparent"
            )}
            strokeWidth="1.25"
          />
        ) : null
      )}
    </svg>
  )
}

export interface OutlookTargetOption {
  value: string
  label: string
}

export default function OutlookPanel({
  blurbs,
  loading,
  failed,
  targets,
  target,
  onTarget,
  footnote,
  summary,
}: {
  summary: string | null
  blurbs: Blurb[] | null
  loading: boolean
  failed: boolean
  targets: OutlookTargetOption[]
  target: string
  onTarget: (value: string) => void
  footnote: string
}) {
  const [opened, setOpened] = useState<Record<string, boolean>>({})
  return (
    <section
      className="not-prose space-y-2"
      aria-label="Outlook"
      aria-busy={loading}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-base font-semibold">Is this unusual?</h3>
        {targets.length > 1 && (
          <ToggleGroup
            className="w-auto"
            aria-label="Describe"
            value={target}
            onValueChange={(v) => v && onTarget(v)}
          >
            {targets.map((t) => (
              <ToggleGroupItem
                key={t.value}
                value={t.value}
                className="px-2 text-xs"
              >
                {t.label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        )}
      </div>
      {failed && (
        <p className="text-sm text-[#666666] dark:text-[#9c9c9c]">
          The comparison could not be loaded.
        </p>
      )}
      {!failed && !blurbs && (
        <p className="text-sm text-[#666666] dark:text-[#9c9c9c]">
          Comparing with 2013–2024…
        </p>
      )}
      {blurbs && blurbs.length === 0 && (
        <p className="text-sm text-[#666666] dark:text-[#9c9c9c]">
          No water here to describe. Move the map over the sea.
        </p>
      )}
      {summary && <p className="text-sm leading-snug font-medium">{summary}</p>}
      {blurbs && blurbs.length > 0 && (
        // A fixed height: opening a row scrolls, and never changes the card's
        // size (on the map, a card that grows is placed again, or dropped)
        <div className="md:max-h-[16.5rem] md:overflow-y-auto md:overscroll-contain md:pr-1">
          <ul
            className={cn(
              "divide-y divide-[#e5e5e5] transition-opacity dark:divide-[#333333]",
              loading && "opacity-60"
            )}
          >
            {blurbs.map((b) => {
              const open = opened[b.id] ?? false
              return (
                <li key={b.id} className="py-1">
                  <button
                    type="button"
                    className="flex w-full cursor-pointer items-center gap-2 text-left"
                    aria-expanded={open}
                    onClick={() => setOpened((o) => ({ ...o, [b.id]: !open }))}
                  >
                    <span className="w-[8.4rem] shrink-0 truncate text-[13px] font-semibold">
                      <span
                        aria-hidden="true"
                        className="mr-1 inline-block w-2 text-[#808080]"
                      >
                        {open ? "▾" : "▸"}
                      </span>
                      {b.title}
                    </span>
                    <span className="min-w-0 flex-1">
                      {b.ranked && <RangeBar {...b.ranked} />}
                    </span>
                    <span
                      className={cn(
                        "shrink-0 rounded px-1.5 py-0.5 text-[11px] font-medium whitespace-nowrap",
                        TONES[b.tone]
                      )}
                    >
                      {b.status}
                    </span>
                  </button>
                  {open && (
                    <p className="mt-1 mb-1 text-[13px] leading-snug">
                      {b.text}
                    </p>
                  )}
                </li>
              )
            })}
          </ul>
          <details className="pt-1 text-xs text-[#666666] dark:text-[#9c9c9c]">
            <summary className="cursor-pointer">How this is judged</summary>
            <p className="mt-1">{footnote}</p>
          </details>
        </div>
      )}
    </section>
  )
}
