"use client"

import { useEffect, useState } from "react"

/**
 * A data set stored as one file per year, all requested at once and each
 * filled in as it arrives (undefined until then). `fetchYear` must be the
 * same function on every render.
 */
export function useYearFiles(
  count: number,
  fetchYear: (index: number) => Promise<Uint8Array>
): { years: (Uint8Array | undefined)[]; failed: number } {
  const [years, setYears] = useState<(Uint8Array | undefined)[]>([])
  const [failed, setFailed] = useState(0)

  useEffect(() => {
    let cancelled = false
    setYears(new Array(count).fill(undefined))
    setFailed(0)
    for (let i = 0; i < count; i += 1) {
      fetchYear(i).then(
        (bytes) => {
          if (cancelled) return
          setYears((prev) => {
            const next = prev.slice()
            next[i] = bytes
            return next
          })
        },
        () => !cancelled && setFailed((n) => n + 1)
      )
    }
    return () => {
      cancelled = true
    }
  }, [count, fetchYear])

  return { years, failed }
}
