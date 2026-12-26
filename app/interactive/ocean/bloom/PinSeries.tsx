"use client"

import { useMemo } from "react"

import { dayOfYearTime, formatDayOfYear, runningMean } from "@/lib/ocean/bloom"
import type { BloomDefinition } from "@/lib/ocean/types"
import { shownUnit } from "@/lib/units"
import TimeSeriesChart, {
  type ChartMarker,
} from "@/components/charts/time-series-chart"
import { Where } from "@/components/map/water-name"

import type { Pin } from "../_shared/pins"

const DAY_MS = 86_400_000

/**
 * One pinned point's year of daily phytoplankton, with what the detection
 * saw: the smoothed curve, the threshold and the start it found. The curve
 * is the average over the block of cells around the pin (the finest daily
 * series the site stores), so the start marked on it is the block's; the
 * pinned cell's own start, from the map, is marked as well when it differs.
 */
export default function PinSeries({
  pin,
  year,
  values,
  seriesStart,
  definition,
  threshold,
  blockStart,
  cellStart,
  blockCells,
  units,
}: {
  pin: Pin
  year: number
  /** the block's whole daily series, from the first day of the surface data */
  values: Float32Array | undefined
  /** UTC ms of the first day of `values` */
  seriesStart: number
  definition: BloomDefinition
  /** the block's threshold this year, in `units`; NaN if unknown */
  threshold: number
  /** day of year, or null when no start was found */
  blockStart: number | null
  cellStart: number | null
  /** cells along each side of the block */
  blockCells: number
  units: string
}) {
  const { times, daily, smoothed, line } = useMemo(() => {
    const first = Math.round((Date.UTC(year, 0, 1) - seriesStart) / DAY_MS)
    const days = Math.round(
      (Date.UTC(year + 1, 0, 1) - Date.UTC(year, 0, 1)) / DAY_MS
    )
    const times = Array.from({ length: days }, (_, d) =>
      dayOfYearTime(year, d + 1)
    )
    const daily = new Float32Array(days).fill(NaN)
    if (values) {
      for (let d = 0; d < days; d++) {
        const i = first + d
        if (i >= 0 && i < values.length) daily[d] = values[i]
      }
    }
    return {
      times,
      daily,
      smoothed: runningMean(daily, definition.smoothDays),
      line: new Float32Array(days).fill(threshold),
    }
  }, [year, values, seriesStart, definition.smoothDays, threshold])

  const color = `var(--pin-${pin.slot})`
  const markers: ChartMarker[] = []
  if (blockStart !== null) {
    markers.push({
      index: blockStart - 1,
      label: `Start: ${formatDayOfYear(blockStart, year, true)}`,
      color,
    })
  }
  if (cellStart !== null && cellStart !== blockStart) {
    markers.push({
      index: cellStart - 1,
      label: `This cell: ${formatDayOfYear(cellStart, year, true)}`,
      color: "var(--area-line)",
      dashed: true,
    })
  }

  return (
    <div data-testid={`pin-series-${pin.slot + 1}`}>
      <p className="mb-1 text-sm">
        <span
          className="mr-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-semibold text-white"
          style={{ background: color }}
        >
          {pin.slot + 1}
        </span>
        <Where lat={pin.lat} lng={pin.lng} />, {year}:{" "}
        <strong data-testid={`pin-start-${pin.slot + 1}`}>
          {blockStart !== null
            ? `bloom starts ${formatDayOfYear(blockStart, year)}`
            : "no bloom start found"}
        </strong>
        {cellStart !== blockStart && (
          <>
            {" "}
            (the pinned cell on its own:{" "}
            {cellStart !== null
              ? formatDayOfYear(cellStart, year)
              : "no start found"}
            )
          </>
        )}
      </p>
      <TimeSeriesChart
        times={times}
        series={[
          {
            id: "daily",
            label: "Daily",
            color: "var(--area-line)",
            values: daily,
            width: 1,
          },
          {
            id: "smoothed",
            label: `${definition.smoothDays}-day average`,
            color,
            values: smoothed,
            width: 2.5,
          },
          {
            id: "threshold",
            label: `Threshold (median + ${Math.round(definition.aboveMedian * 100)}%)`,
            color: "var(--area-line)",
            values: line,
            dashed: true,
            width: 1.5,
          },
        ]}
        unit={shownUnit(units, "metric")}
        markers={markers}
        // no time cursor: the chart shows the whole of the chosen year
        selectedIndex={-1}
        formatValue={(v) => v.toFixed(2)}
        formatTime={(t) =>
          new Date(t).toLocaleDateString("en-GB", {
            day: "numeric",
            month: "long",
            year: "numeric",
            timeZone: "UTC",
          })
        }
        baseline={0}
        height={190}
        label={`Daily surface phytoplankton in ${year} near pin ${pin.slot + 1}, ${units}, average of ${blockCells} by ${blockCells} model cells, with the bloom-start threshold and the detected start date`}
        csvName={`phytoplankton-${year}-pin-${pin.slot + 1}`}
      />
    </div>
  )
}
