"use client"

import { useEffect, useState } from "react"

import { fetchCurrentsYear } from "@/lib/ocean/fetchers"

/**
 * The yearly current files, loaded outward from the year being looked at.
 *
 * All eleven years are 27 MB, too much to hold the page for. The year in
 * view is requested first and is all the page needs to start; the others
 * follow one at a time, nearest first, so that by the time someone drags
 * the slider there the months are already in memory. With `all` false
 * (data-saver, or a device short of memory) only the neighbouring years
 * are fetched ahead.
 */
export function useCurrentsYears(
  count: number,
  focus: number,
  all: boolean
): { years: (Uint8Array | undefined)[]; failed: number } {
  const [years, setYears] = useState<(Uint8Array | undefined)[]>([])
  const [failed, setFailed] = useState<number[]>([])

  useEffect(() => {
    if (count === 0) return
    let cancelled = false
    const order = Array.from({ length: count }, (_, i) => i)
      .sort((a, b) => Math.abs(a - focus) - Math.abs(b - focus))
      .filter((i) => all || Math.abs(i - focus) <= 1)
    ;(async () => {
      for (const i of order) {
        if (cancelled) return
        try {
          // Already-fetched years resolve at once (fetchers memoise them)
          const bytes = await fetchCurrentsYear(i)
          if (cancelled) return
          setYears((prev) => {
            if (prev[i] === bytes) return prev
            const next = prev.slice()
            next.length = count
            next[i] = bytes
            return next
          })
        } catch {
          if (!cancelled)
            setFailed((prev) => (prev.includes(i) ? prev : [...prev, i]))
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [count, focus, all])

  return { years, failed: failed.length }
}
