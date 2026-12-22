"use client"

import { useEffect, useRef, useState } from "react"

import {
  bracket,
  loadFrame,
  peekFrame,
  type ForecastManifest,
} from "@/lib/ocean/forecast"

/** Forecast hours played per second: three days in about 8 s */
export const HOURS_PER_SECOND = 9
/** A long gap between animation frames (a hidden tab) must not skip hours */
const MAX_FRAME_MS = 100
/** Frames fetched side by side */
const CONCURRENCY = 6

export interface Selection {
  region: string
  variable: string
  level: string
}

/**
 * Fetches every frame of one variable and level, starting at the step on
 * the map and working outwards, so what plays next arrives first. Returns
 * how many have arrived (a new number whenever one does) and whether any
 * failed.
 */
export function useForecastFrames(
  manifest: ForecastManifest | undefined,
  sel: Selection,
  hours: number[] | undefined,
  fromHour: number
) {
  const [loaded, setLoaded] = useState(0)
  const [failed, setFailed] = useState(0)
  // Where to start, read once per selection (not a reason to start again)
  const fromRef = useRef(fromHour)
  useEffect(() => {
    fromRef.current = fromHour
  }, [fromHour])

  const { region, variable, level } = sel
  useEffect(() => {
    if (!manifest || !hours) return
    let cancelled = false
    const start = bracket(hours, fromRef.current).step
    // start, start + 1, start + 2 ... then the steps before it
    const order = [
      ...hours.map((_, i) => i).slice(start),
      ...hours.map((_, i) => i).slice(0, start),
    ]
    let have = 0
    let bad = 0
    const count = () => {
      if (!cancelled) {
        setLoaded(have)
        setFailed(bad)
      }
    }
    let next = 0
    const worker = async () => {
      while (!cancelled && next < order.length) {
        const step = order[next++]
        const key = { region, variable, level, step }
        if (peekFrame(manifest, key) instanceof Uint8Array) {
          have++
          continue
        }
        try {
          await loadFrame(manifest, key)
          have++
        } catch {
          bad++
        }
        count()
      }
    }
    have = 0
    count()
    void Promise.all(Array.from({ length: CONCURRENCY }, worker)).then(count)
    return () => {
      cancelled = true
    }
  }, [manifest, hours, region, variable, level])

  return { loaded, failed }
}

/**
 * Moves the hour along while playing, a little every animation frame, and
 * loops at the end of the forecast. It waits when the frames for where it
 * is going have not arrived (`ready`), rather than showing stale ones.
 */
export function useForecastClock({
  playing,
  hour,
  setHour,
  lastHour,
  ready,
}: {
  playing: boolean
  hour: number
  setHour: (hour: number) => void
  lastHour: number
  ready: (hour: number) => boolean
}) {
  const [waiting, setWaiting] = useState(false)
  const hourRef = useRef(hour)
  const readyRef = useRef(ready)
  useEffect(() => {
    readyRef.current = ready
    // While playing, the clock owns the hour: a render's hour can be a frame
    // behind it (its effect runs after the next tick), and taking it back
    // made the map flick between two hours. Moving the hour from outside
    // (the strip, the step buttons) stops playback first.
    if (!playing) hourRef.current = hour
  })

  useEffect(() => {
    if (!playing || lastHour <= 0) return
    let before = performance.now()
    let wasWaiting = false
    let raf = requestAnimationFrame(function tick(now) {
      const elapsed = Math.min(MAX_FRAME_MS, now - before)
      before = now
      let wanted = hourRef.current + (elapsed / 1000) * HOURS_PER_SECOND
      // Past the last hour, straight round to the first, without a pause
      if (wanted > lastHour) wanted = 0
      const go = readyRef.current(wanted)
      if (go) {
        hourRef.current = wanted
        setHour(wanted)
      }
      if (go === wasWaiting) {
        wasWaiting = !go
        setWaiting(!go)
      }
      raf = requestAnimationFrame(tick)
    })
    return () => {
      cancelAnimationFrame(raf)
      setWaiting(false)
    }
  }, [playing, lastHour, setHour])

  return { waiting: playing && waiting }
}
