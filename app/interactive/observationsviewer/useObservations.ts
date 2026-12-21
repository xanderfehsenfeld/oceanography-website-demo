"use client"

import { useEffect } from "react"
import { preload } from "swr"
import useSWRImmutable from "swr/immutable"

import {
  parseBottles,
  parseCasts,
  START_YEAR,
  YEAR_COUNT,
  type Cast,
  type CastData,
} from "./observations"

const fetchTable = async (year: number, kind: "info" | "obs" | "mod") => {
  const file = `/data/combined_bottle_${year}_cas7_t0_x4b_${kind}.json`
  const response = await fetch(file)
  if (!response.ok) throw new Error(`${file}: ${response.status}`)
  return response.json()
}

/** Where and when every cast of the record was made: about 0.6 MB in all */
const fetchCasts = async (): Promise<Cast[]> => {
  const years = Array.from({ length: YEAR_COUNT }, (_, i) => START_YEAR + i)
  const tables = await Promise.all(
    years.map(async (year) => parseCasts(year, await fetchTable(year, "info")))
  )
  return tables.flat()
}

const bottlesKey = (year: number) => ["observations", "bottles", year] as const
const fetchBottles = async ([, , year]: ReturnType<typeof bottlesKey>): Promise<
  Map<string, CastData>
> => {
  const [measured, model] = await Promise.all([
    fetchTable(year, "obs"),
    // The measurements are worth showing without the model
    fetchTable(year, "mod").catch(() => null),
  ])
  return parseBottles(year, measured, model)
}

/**
 * The bottle data: every cast's place and time at once, and what was
 * measured and modelled (about 2 MB a year) for the year shown. The year after is
 * fetched ahead, so that playback doesn't wait for it.
 */
export function useObservations(year: number) {
  const casts = useSWRImmutable(["observations", "casts"], fetchCasts)
  const bottles = useSWRImmutable(bottlesKey(year), fetchBottles)

  const loaded = bottles.data !== undefined
  useEffect(() => {
    if (loaded && year + 1 < START_YEAR + YEAR_COUNT)
      // A failure here is reported if the year is ever shown
      Promise.resolve(preload(bottlesKey(year + 1), fetchBottles)).catch(
        () => undefined
      )
  }, [loaded, year])

  return {
    casts: casts.data,
    castsError: casts.error as unknown,
    bottles: bottles.data,
    bottlesError: bottles.error as unknown,
  }
}
