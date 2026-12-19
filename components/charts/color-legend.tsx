import {
  scalePosition,
  scaleValue,
  type ColorScale,
} from "@/lib/ocean/colormap"

/**
 * Horizontal colour bar with end and middle values, and a marker for the
 * value under the pointer.
 */
export default function ColorLegend({
  scale,
  units,
  format,
  marker,
  marks,
  className = "",
}: {
  scale: ColorScale
  units: string
  format: (v: number) => string
  marker?: number | null
  /** fixed values to notch on the bar (e.g. a threshold) */
  marks?: number[]
  className?: string
}) {
  const stops = Array.from({ length: 11 }, (_, i) => scale.interpolate(i / 10))
  const ticks = [0, 0.5, 1]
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
      <div className="mt-0.5 flex justify-between text-[11px] tabular-nums opacity-80">
        {ticks.map((t) => (
          <span key={t}>
            {format(scaleValue(scale, t))}
            {t === 1 ? ` ${units}` : ""}
          </span>
        ))}
      </div>
    </div>
  )
}
