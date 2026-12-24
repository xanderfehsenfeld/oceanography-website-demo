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
  briefing,
  blurbs,
  loading,
  failed,
  targets,
  target,
  onTarget,
  footnote,
  summary,
  selected,
  onSelect,
}: {
  /** The days to come, a sentence each (briefing.ts) */
  briefing: string[]
  summary: string | null
  /** The row of the variable on the map: the only one explained in words */
  selected: string | null
  /** Puts a row's variable on the map; null for a row that cannot be */
  onSelect: (id: string) => (() => void) | null
  blurbs: Blurb[] | null
  loading: boolean
  failed: boolean
  targets: OutlookTargetOption[]
  target: string
  onTarget: (value: string) => void
  footnote: string
}) {
  const [tab, setTab] = useState<"words" | "unusual">("words")
  const inWords = tab === "words"
  return (
    <section
      className="not-prose space-y-2"
      aria-label="Outlook"
      aria-busy={loading}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <ToggleGroup
          className="w-auto"
          aria-label="Outlook"
          value={tab}
          onValueChange={(v) => setTab(v as typeof tab)}
        >
          <ToggleGroupItem value="words" className="px-2">
            In words
          </ToggleGroupItem>
          <ToggleGroupItem value="unusual" className="px-2">
            Is this unusual?
          </ToggleGroupItem>
        </ToggleGroup>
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
      {inWords && (
        <ul
          className="space-y-1.5 text-[13px] leading-snug"
          data-testid="briefing"
        >
          {briefing.map((sentence) => (
            <li key={sentence}>{sentence}</li>
          ))}
          {briefing.length === 0 && <li>Reading the forecast…</li>}
        </ul>
      )}
      {!inWords && failed && (
        <p className="text-sm text-[#666666] dark:text-[#9c9c9c]">
          The comparison could not be loaded.
        </p>
      )}
      {!inWords && !failed && !blurbs && (
        <p className="text-sm text-[#666666] dark:text-[#9c9c9c]">
          Comparing with 2013–2024…
        </p>
      )}
      {!inWords && blurbs && blurbs.length === 0 && (
        <p className="text-sm text-[#666666] dark:text-[#9c9c9c]">
          No water here to describe. Move the map over the sea.
        </p>
      )}
      {!inWords && summary && (
        <p className="text-sm leading-snug font-medium">{summary}</p>
      )}
      {!inWords && blurbs && blurbs.length > 0 && (
        // A fixed height at most: a long explanation scrolls rather than
        // making the card on the map ever taller
        <div className="md:max-h-[16.5rem] md:overflow-x-hidden md:overflow-y-auto md:overscroll-contain md:pr-1">
          <ul
            className={cn(
              "divide-y divide-[#e5e5e5] transition-opacity dark:divide-[#333333]",
              loading && "opacity-60"
            )}
          >
            {blurbs.map((b) => {
              const open = b.id === selected
              const select = onSelect(b.id)
              const row = (
                <>
                  <span className="w-[8.4rem] shrink-0 truncate text-[13px] font-semibold">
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
                </>
              )
              const rowClass =
                "flex w-full items-center gap-2 rounded px-1 py-0.5 text-left"
              return (
                <li key={b.id} className="py-0.5">
                  {select && !open ? (
                    <button
                      type="button"
                      title={`Show ${b.title.toLowerCase()} on the map`}
                      className={cn(
                        rowClass,
                        "cursor-pointer hover:bg-map-panel-foreground/8"
                      )}
                      onClick={select}
                    >
                      {row}
                    </button>
                  ) : (
                    <div
                      className={cn(
                        rowClass,
                        open && "bg-map-panel-foreground/8"
                      )}
                      aria-current={open || undefined}
                    >
                      {row}
                    </div>
                  )}
                  {open && (
                    <p className="mx-1 mt-1 mb-1 text-[13px] leading-snug">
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
