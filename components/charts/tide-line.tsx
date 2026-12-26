import type { Mooring } from "@/lib/ocean/forecast"
import { tideAt, tideTrend } from "@/lib/ocean/tide"
import { windAt, windText } from "@/lib/ocean/wind"
import { signedLevel } from "@/lib/units"
import { cn } from "@/lib/utils"
import { useUnitSystem } from "@/components/settings/unit-system"

/**
 * One line of words with a time control: the sea level and wind at a
 * mooring at the time shown. The place comes last, so a narrow panel cuts
 * that off first. Nothing where the series has neither.
 */
export default function TideLine({
  mooring,
  hour,
  withWind = true,
  className,
}: {
  mooring: Mooring
  /** hours from the start of the mooring's series */
  hour: number
  /** false for a view under the surface, which the wind says nothing about */
  withWind?: boolean
  className?: string
}) {
  const system = useUnitSystem()
  const level = tideAt(mooring.zeta, hour)
  const wind = withWind ? windAt(mooring.wind, hour) : null
  const said = [
    level === level &&
      `Sea level ${signedLevel(level, system)}${tideTrend(mooring.zeta, hour)}`,
    wind && `wind ${windText(wind)}`,
  ].filter(Boolean)
  if (!said.length) return null
  const text = `${said.join(" · ")}, ${mooring.label}`
  return (
    <p
      className={cn("truncate text-[11px] leading-4 tabular-nums", className)}
      title={text}
      data-testid="tide-line"
    >
      {text}
    </p>
  )
}
