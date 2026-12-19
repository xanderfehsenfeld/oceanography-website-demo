"use client"

import { useState } from "react"

const MONTHS = ["J", "F", "M", "A", "M", "J", "J", "A", "S", "O", "N", "D"]
const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
]

/**
 * Years down, months across: one cell per month, coloured by value. Each
 * cell is a button that selects that month.
 */
export default function MonthMatrix({
  startYear,
  values,
  colorFor,
  formatValue,
  selectedIndex,
  onSelect,
  label,
}: {
  startYear: number
  /** one value per month starting in January of startYear */
  values: ArrayLike<number>
  colorFor: (v: number) => string
  formatValue: (v: number) => string
  selectedIndex: number
  onSelect: (index: number) => void
  label: string
}) {
  const [hover, setHover] = useState<number | null>(null)
  const years = Math.ceil(values.length / 12)
  const shown = hover ?? selectedIndex
  const describe = (i: number) =>
    `${MONTH_NAMES[i % 12]} ${startYear + Math.floor(i / 12)}: ${
      values[i] === values[i] ? formatValue(values[i]) : "no data"
    }`

  return (
    <div className="not-prose" role="group" aria-label={label}>
      <div
        className="grid gap-[2px] text-[10px] text-[#666666] dark:text-[#9c9c9c]"
        style={{ gridTemplateColumns: "2.5rem repeat(12, minmax(0, 1fr))" }}
        onPointerLeave={() => setHover(null)}
      >
        <span />
        {MONTHS.map((m, i) => (
          <span key={i} className="text-center">
            {m}
          </span>
        ))}
        {Array.from({ length: years }, (_, y) => (
          <div key={y} className="contents">
            <span className="pr-1 text-right leading-5 tabular-nums">
              {startYear + y}
            </span>
            {MONTHS.map((_, m) => {
              const i = y * 12 + m
              if (i >= values.length) return <span key={m} />
              const v = values[i]
              const selected = i === selectedIndex
              return (
                <button
                  key={m}
                  type="button"
                  aria-label={describe(i)}
                  aria-pressed={selected}
                  onClick={() => onSelect(i)}
                  onPointerEnter={() => setHover(i)}
                  onFocus={() => setHover(i)}
                  onBlur={() => setHover(null)}
                  className={
                    "h-5 cursor-pointer rounded-[2px] outline-none focus-visible:ring-2 focus-visible:ring-sky-500 " +
                    (selected
                      ? // above its neighbours, which would cover the ring
                        "relative z-10 ring-2 ring-[#191919] ring-offset-1 ring-offset-white dark:ring-[#efefef] dark:ring-offset-[#191919]"
                      : "")
                  }
                  style={{ background: v === v ? colorFor(v) : "transparent" }}
                />
              )
            })}
          </div>
        ))}
      </div>
      <p className="mt-1 h-4 text-xs text-[#191919] tabular-nums dark:text-[#efefef]">
        {describe(shown)}
      </p>
    </div>
  )
}
