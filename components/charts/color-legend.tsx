import { precisionFixed } from "d3"

import {
  scalePosition,
  scaleValue,
  type ColorScale,
} from "@/lib/ocean/colormap"
import { ticksIn, type ShownUnit } from "@/lib/units"

/** Of the bar's width, kept free of numbers at the right for the unit */
const UNIT_SHARE = 0.12
/** About so many round numbers */
const ROUND_TICKS = 4

/**
 * Horizontal colour bar with end and middle values, and a marker for the
 * value under the pointer. In a unit the data is not in, the ends are seldom
 * round: the bar then has round numbers where they are.
 */
export default function ColorLegend({
  scale,
  unit,
  scaleBy = 1,
  format,
  marker,
  marks,
  className = "",
}: {
  scale: ColorScale
  unit: ShownUnit
  /** from the scale's values to the unit's metric ones, such as m/s to cm/s */
  scaleBy?: number
  /**
   * Writes a value that is in the unit shown; given the decimals when the
   * number is a round one of a converted unit
   */
  format: (shown: number, digits?: number) => string
  marker?: number | null
  /** fixed values to notch on the bar (e.g. a threshold) */
  marks?: number[]
  className?: string
}) {
  const stops = Array.from({ length: 11 }, (_, i) => scale.interpolate(i / 10))
  const isConverted = unit.name !== unit.metric
  const ticks = [0, 0.5, 1]
  const round = isConverted
    ? ticksIn(
        unit,
        scale.domain[0] * scaleBy,
        scale.domain[1] * scaleBy,
        ROUND_TICKS
      )
        .map(({ at, value }) => ({
          value,
          left: scalePosition(scale, at / scaleBy),
        }))
        .filter(({ left }) => left <= 1 - UNIT_SHARE)
    : []
  // As many decimals as tell one from the next
  const digits =
    round.length > 1 ? precisionFixed(round[1].value - round[0].value) : 0
  const markerAt =
    marker !== null && marker !== undefined && marker === marker
      ? scalePosition(scale, marker)
      : null
  return (
    <div className={`w-full ${className}`}>
      <div
        className="relative h-2.5 rounded-sm"
        style={{ background: `linear-gradient(to right, ${stops.join(",")})` }}
      >
        {marks?.map((m) => (
          <div
            key={m}
            aria-hidden
            className="absolute top-0 h-full w-[3px] -translate-x-1/2 border-x border-black bg-white"
            style={{ left: `${scalePosition(scale, m) * 100}%` }}
          />
        ))}
        {markerAt !== null && (
          <div
            aria-hidden
            className="absolute -top-1 h-[18px] w-[3px] -translate-x-1/2 rounded-sm border border-white bg-black"
            style={{ left: `${markerAt * 100}%` }}
          />
        )}
      </div>
      {isConverted ? (
        <div className="relative mt-0.5 h-[1.5em] text-[11px] tabular-nums opacity-80">
          {round.map(({ value, left }) => (
            <span
              key={value}
              className="absolute"
              style={{
                left: `${left * 100}%`,
                // One at the very start is kept inside the card
                transform: `translateX(${left < 0.04 ? "0" : "-50%"})`,
              }}
            >
              {format(value, digits)}
            </span>
          ))}
          <span className="absolute right-0">{unit.name}</span>
        </div>
      ) : (
        <div className="mt-0.5 flex justify-between text-[11px] tabular-nums opacity-80">
          {ticks.map((t) => (
            <span key={t}>
              {format(scaleValue(scale, t) * scaleBy)}
              {t === 1 ? ` ${unit.name}` : ""}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}
