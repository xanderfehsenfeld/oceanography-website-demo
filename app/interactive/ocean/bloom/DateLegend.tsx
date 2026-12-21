import { MONTH_STARTS } from "@/lib/ocean/bloom"
import { scalePosition, type ColorScale } from "@/lib/ocean/colormap"

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug"]

/**
 * Colour bar for dates: a named tick at the first of each month, instead
 * of day numbers. `marker` is the day under the pointer.
 */
export default function DateLegend({
  scale,
  marker,
}: {
  scale: ColorScale
  marker?: number | null
}) {
  const [first, last] = scale.domain
  const stops = Array.from({ length: 11 }, (_, i) => scale.interpolate(i / 10))
  const months = MONTH_STARTS.map((day, m) => ({ day, m })).filter(
    ({ day }) => day >= first && day <= last
  )
  const at = (day: number) => `${((day - first) / (last - first)) * 100}%`
  return (
    <div className="w-full" data-testid="date-legend">
      <div
        className="relative h-2.5 rounded-sm"
        style={{ background: `linear-gradient(to right, ${stops.join(",")})` }}
      >
        {marker !== null && marker !== undefined && marker === marker && (
          <div
            aria-hidden
            className="absolute -top-1 h-[18px] w-[3px] -translate-x-1/2 rounded-sm border border-white bg-black"
            style={{ left: `${scalePosition(scale, marker) * 100}%` }}
          />
        )}
      </div>
      <div className="relative mt-0.5 h-4 text-[11px] opacity-80">
        {months.map(({ day, m }) =>
          // a tick at the right-hand end carries its label on the left
          (day - first) / (last - first) > 0.9 ? (
            <span
              key={m}
              className="absolute top-0 -translate-x-full border-r border-map-panel-foreground/60 pr-0.5 leading-4 whitespace-nowrap"
              style={{ left: at(day) }}
            >
              {SHORT_MONTHS[m]}
            </span>
          ) : (
            <span
              key={m}
              className="absolute top-0 border-l border-map-panel-foreground/60 pl-0.5 leading-4 whitespace-nowrap"
              style={{ left: at(day) }}
            >
              {SHORT_MONTHS[m]}
            </span>
          )
        )}
      </div>
      <div className="flex justify-between text-[10px] opacity-70">
        <span>← earlier</span>
        <span>ticks: 1st of the month</span>
        <span>later →</span>
      </div>
    </div>
  )
}
