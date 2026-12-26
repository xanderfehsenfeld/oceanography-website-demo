"use client"

import { useDeferredValue, useEffect, useMemo, useState } from "react"

import { loadRegions, type RegionGrid } from "@/lib/places/regions"
import { useUnitSystem } from "@/components/settings/unit-system"
import type { TrackBuffer } from "@/app/interactive/trackBuffer"

import { summarizeRoutes, traceRoutes } from "./pathSummary"
import TypedText from "./TypedText"

/** In words, where the drifters picked on the map go (see pathSummary.ts) */
export default function PathSummaryCard({
  tracks,
  drifterIds,
  startFrame,
  endFrame,
  hoursPerFrame,
}: {
  tracks: TrackBuffer
  /** The drifters picked; the same array for as long as they are the same */
  drifterIds: number[] | undefined
  startFrame: number
  endFrame: number
  hoursPerFrame: number
}) {
  const system = useUnitSystem()
  // Undefined while loading, null when the names cannot be had
  const [grid, setGrid] = useState<RegionGrid | null>()
  useEffect(() => {
    let current = true
    loadRegions().then((loaded) => current && setGrid(loaded))
    return () => {
      current = false
    }
  }, [])

  // The paths on the map keep up with the pointer; the words may follow
  const ids = useDeferredValue(drifterIds)
  const summary = useMemo(
    () =>
      grid && ids?.length
        ? summarizeRoutes(
            traceRoutes(grid, tracks, ids, startFrame, endFrame, hoursPerFrame),
            system
          )
        : null,
    [grid, tracks, ids, startFrame, endFrame, hoursPerFrame, system]
  )

  return (
    // A fixed size, as the status has: the words change with every move. On a
    // phone the map is small, and the card only as tall as its words
    <div
      className="w-64 text-xs leading-snug in-data-filling:in-data-[placement=land]:w-full md:min-h-48"
      data-testid="path-summary"
    >
      <p className="mb-1 font-semibold">Where they go</p>
      {summary ? (
        <TypedText text={summary.text} strong={summary.places} />
      ) : (
        <p>
          {grid === null
            ? "The names of the waters could not be loaded."
            : "Point at some drifters to read where they begin, what they pass and where they end up."}
        </p>
      )}
    </div>
  )
}
