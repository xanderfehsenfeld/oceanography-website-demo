"use client"

import { useEffect, useState } from "react"

import { fetchSurfaceDay } from "@/lib/ocean/fetchers"

/**
 * Recently viewed days, newest last. Each day is a full-resolution field
 * (~2.5 MB as floats), so this is a small LRU rather than the SWR cache,
 * which would keep every day ever viewed.
 */
const MAX_DAYS = 48
/** Days being fetched and decoded at once (there are this many workers). */
const MAX_IN_FLIGHT = 4
const cache = new Map<string, Promise<Float32Array>>()
let inFlight = 0
/** The newest request that had to wait for a free slot; older ones are dropped. */
let waiting: (() => void) | null = null

export function loadSurfaceDay(variable: string, day: number) {
  const key = `${variable}/${day}`
  let p = cache.get(key)
  if (p) {
    cache.delete(key) // re-insert as most recent
  } else {
    inFlight++
    p = fetchSurfaceDay(variable, day)
    const settled = () => {
      inFlight--
      const next = waiting
      waiting = null
      next?.()
    }
    p.then(settled, () => {
      cache.delete(key)
      settled()
    })
  }
  cache.set(key, p)
  while (cache.size > MAX_DAYS) {
    cache.delete(cache.keys().next().value as string)
  }
  return p
}

/** Fetch a day in the background, unless everything is busy with wanted days. */
export function prefetchSurfaceDay(variable: string, day: number) {
  if (cache.has(`${variable}/${day}`) || inFlight >= MAX_IN_FLIGHT - 1) return
  void loadSurfaceDay(variable, day).catch(() => undefined)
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
    // Start at once when there is a free slot. Otherwise wait for one, and
    // let a newer request take this one's place: dragging the slider across
    // hundreds of days then loads the day it is on now, not every day passed.
    if (cache.has(key) || inFlight < MAX_IN_FLIGHT) void load()
    else waiting = load
    return () => {
      cancelled = true
      if (waiting === load) waiting = null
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
