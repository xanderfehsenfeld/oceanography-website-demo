"use client"

import { useEffect, useState } from "react"

import { fetchSurfaceDay } from "@/lib/ocean/fetchers"

/**
 * Recently viewed days, newest last. Each day is a full-resolution field
 * (~2.5 MB as floats), so this is a small LRU rather than the SWR cache,
 * which would keep every day ever viewed.
 */
const MAX_DAYS = 24
const SCRUB_DELAY_MS = 120
const cache = new Map<string, Promise<Float32Array>>()

export function loadSurfaceDay(variable: string, day: number) {
  const key = `${variable}/${day}`
  let p = cache.get(key)
  if (p) {
    cache.delete(key) // re-insert as most recent
  } else {
    p = fetchSurfaceDay(variable, day)
    p.catch(() => cache.delete(key))
  }
  cache.set(key, p)
  while (cache.size > MAX_DAYS) {
    cache.delete(cache.keys().next().value as string)
  }
  return p
}

/**
 * The field for one day, keeping the previous day on screen while the next
 * one loads (so scrubbing and playback don't flash an empty map).
 */
export function useSurfaceDay(variable: string, day: number) {
  const key = `${variable}/${day}`
  const [loaded, setLoaded] = useState<{
    key: string
    values: Float32Array
  } | null>(null)
  const [error, setError] = useState<{ key: string; message: string } | null>(
    null
  )

  useEffect(() => {
    let cancelled = false
    const load = () =>
      loadSurfaceDay(variable, day).then(
        (values) => !cancelled && setLoaded({ key, values }),
        (e: Error) => !cancelled && setError({ key, message: e.message })
      )
    // Days already fetched show at once. Otherwise wait a moment, so dragging
    // the slider across hundreds of days only fetches where it pauses.
    let timer: ReturnType<typeof setTimeout> | undefined
    if (cache.has(key)) void load()
    else timer = setTimeout(load, SCRUB_DELAY_MS)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [variable, day, key])

  return {
    /** the latest loaded field (may be for a previous day while loading) */
    values: loaded?.values ?? null,
    /** which variable/day `values` belongs to */
    loadedKey: loaded?.key ?? null,
    isLoading: loaded?.key !== key && error?.key !== key,
    error: error?.key === key ? error.message : null,
  }
}
