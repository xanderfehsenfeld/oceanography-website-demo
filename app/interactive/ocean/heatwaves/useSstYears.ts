"use client"

import { useEffect, useState } from "react"

import { fetchSstAnomalyYear } from "@/lib/ocean/fetchers"

/**
 * Every year's anomaly frames, each filled in as it arrives (undefined until
 * then), so charts can draw the years they have instead of waiting for all
 * ~8 MB.
 */
export function useSstYears(count: number): (Uint8Array | undefined)[] {
  const [years, setYears] = useState<(Uint8Array | undefined)[]>([])

  useEffect(() => {
    let cancelled = false
    setYears(new Array(count).fill(undefined))
    for (let i = 0; i < count; i++) {
      fetchSstAnomalyYear(i).then(
        (bytes) => {
          if (cancelled) return
          setYears((prev) => {
            const next = prev.slice()
            next[i] = bytes
            return next
          })
        },
        () => undefined // the map's own request for this year reports errors
      )
    }
    return () => {
      cancelled = true
    }
  }, [count])

  return years
}
