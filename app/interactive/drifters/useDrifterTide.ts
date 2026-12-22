import { useMemo } from "react"

import { nearestMooring } from "@/lib/ocean/forecast-timeline"
import { nights } from "@/lib/ocean/sun"
import { windAt } from "@/lib/ocean/wind"
import type { MapWind } from "@/components/map/deck/wind-mark"

import { hourOf, useTideAndWind } from "../ocean/_shared/useTideAndWind"

/**
 * The sea level and wind for a page of drifters, which float at the surface:
 * at the forecast's mooring nearest where its map opens.
 */
export function useDrifterTide(
  /** UTC ms of each frame */
  moments: number[],
  /** the frame on the map */
  frame: number,
  home: { lat: number; lng: number }
) {
  const from = moments[0] ?? null
  const to = moments[moments.length - 1] ?? null
  const series = useTideAndWind(from)
  const { lat, lng } = home
  const mooring = useMemo(
    () =>
      series && nearestMooring(Object.values(series.moorings), { lat, lng }),
    [series, lat, lng]
  )
  const dark = useMemo(
    () => (from !== null && to !== null ? nights(from, to, lat, lng) : []),
    [from, to, lat, lng]
  )
  if (!series || !mooring || from === null || to === null) return null

  const hour = hourOf(series, moments[frame] ?? from)
  const wind: MapWind = { mooring, wind: windAt(mooring.wind, hour) }
  return {
    mooring,
    hour,
    wind,
    /** for `SliderTide`, with the time chosen */
    slider: { zeta: mooring.zeta, start: series.start, from, to, nights: dark },
  }
}
