"use client"

import { useEffect, useRef, useState } from "react"

import {
  loadSurfaceFrames,
  type SurfaceFrames,
} from "@/lib/ocean/surface-frames-loader"

import {
  loadSurfaceDay,
  prefetchSurfaceDay,
  useSurfaceDay,
} from "./useSurfaceDay"

/** Days a second while playing day by day */
export const DAYS_PER_SECOND = 9
/** Steps a second while playing in steps of several days (weeks) */
export const STEPS_PER_SECOND = 4
/** Months are fetched this far ahead of the playhead, in seconds of playback */
const LOOKAHEAD_S = 3.5
/** Whole days are fetched this many steps ahead where there are no month files */
const DAYS_AHEAD = 8
/** Whole days being fetched ahead of need at once (a day is ~1.1 MB) */
const MAX_BACKGROUND = 3
/** The longest time one animation frame may count for: a hidden tab resumes where it was */
const MAX_FRAME_MS = 100

// Whole days that playback can draw at once. loadSurfaceDay only gives
// promises, and an animation loop needs an answer now. The arrays are the
// loader's own, so this adds no copies.
const MAX_READY = 16
const ready = new Map<string, Float32Array>()
const pending = new Set<string>()
const failed = new Set<string>()

/**
 * A full-resolution day if it has loaded, null while it is loading, or
 * "error". Starts the download, unless `background` and enough are running.
 */
function peekDay(
  variable: string,
  day: number,
  background = false
): Float32Array | null | "error" {
  const key = `${variable}/${day}`
  const values = ready.get(key)
  if (values) return values
  // Reported once: the next request for the day tries again
  if (failed.delete(key)) return "error"
  if (pending.has(key) || (background && pending.size >= MAX_BACKGROUND)) {
    return null
  }
  pending.add(key)
  loadSurfaceDay(variable, day)
    .then(
      (loaded) => {
        ready.set(key, loaded)
        while (ready.size > MAX_READY) {
          ready.delete(ready.keys().next().value as string)
        }
      },
      () => failed.add(key)
    )
    .finally(() => pending.delete(key))
  return null
}

interface Shown {
  /** the day this is, as the page knows it */
  day: number
  variable: string
  values: Float32Array
  valuesNext: Float32Array | null
  blend: number
  /** the field of `day` itself, to keep up when playback stops */
  settle: Float32Array
  source: "frames" | "days"
}

export interface SurfacePlaybackOptions {
  variable: string
  /** The page's day: shown while paused, kept up to date while playing */
  day: number
  dayCount: number
  playing: boolean
  /** Days between the fields playback blends: 1, or 7 for weeks */
  stepDays: number
  /** Called with each day playback reaches; must be stable between renders */
  setDay: (day: number) => void
  /** Called with false at the end of the record or when a day can't be read; must be stable */
  setPlaying: (playing: boolean) => void
}

/**
 * The surface explorer's field for the map, paused or playing.
 *
 * Paused, it is the full-resolution day (useSurfaceDay). Playing, a
 * fractional playhead advances on every animation frame and the map blends
 * between two fields: the prerendered half-resolution frames where they
 * exist (lib/ocean/surface-frames.ts), whole days otherwise. The playhead
 * never passes a field that has not loaded: it holds there and carries on
 * when the field arrives. When playback stops, the last field stays up
 * until the full-resolution day is in.
 */
export function useSurfacePlayback({
  variable,
  day,
  dayCount,
  playing,
  stepDays,
  setDay,
  setPlaying,
}: SurfacePlaybackOptions) {
  // The full-resolution loader stays on the day playback started from: it
  // must not fetch every day that plays past.
  const [pausedDay, setPausedDay] = useState(day)
  if (!playing && pausedDay !== day) setPausedDay(day)
  const full = useSurfaceDay(variable, playing ? pausedDay : day)

  // undefined until the manifest has been looked for; null when there is none
  const [frames, setFrames] = useState<SurfaceFrames | null | undefined>()
  useEffect(() => {
    let cancelled = false
    void loadSurfaceFrames().then((f) => !cancelled && setFrames(f))
    return () => {
      cancelled = true
    }
  }, [])

  const [shown, setShown] = useState<Shown | null>(null)
  const [waiting, setWaiting] = useState(false)

  const dayRef = useRef(day)
  useEffect(() => {
    dayRef.current = day
  }, [day])

  // Paused: fetch a step either way once the day on screen has loaded, so
  // stepping feels instant.
  useEffect(() => {
    if (playing || full.isLoading) return
    for (const d of [day - stepDays, day + stepDays]) {
      if (d >= 0 && d < dayCount) prefetchSurfaceDay(variable, d)
    }
  }, [playing, full.isLoading, day, stepDays, dayCount, variable])

  useEffect(() => {
    if (!playing || frames === undefined) return
    const last = dayCount - 1
    const step = Math.max(1, stepDays)
    const daysPerMs =
      (step === 1 ? DAYS_PER_SECOND : STEPS_PER_SECOND * step) / 1000

    // The playhead, in days. The fields blended are `step` days apart,
    // counted from where playback started.
    let playhead = dayRef.current >= last ? 0 : dayRef.current
    let anchor = playhead
    let reported = dayRef.current
    let seen = dayRef.current
    if (playhead !== reported) {
      reported = playhead
      setDay(playhead)
    }
    let wasWaiting = false
    let previous: Shown | null = null

    /** The field for a day if it is in memory; asks for it otherwise. */
    const field = (d: number): Float32Array | null | "error" => {
      const frame = frames?.frame(variable, d)
      return frame !== undefined ? frame : peekDay(variable, d)
    }
    const keyAfter = (d: number) => Math.min(last, d + step)
    const keyAtOrBefore = (p: number) =>
      Math.min(last, anchor + Math.floor((p - anchor) / step) * step)

    const stop = () => {
      setWaiting(false)
      setPlaying(false)
    }

    let before = performance.now()
    let raf = requestAnimationFrame(function tick(now) {
      // A long gap (a hidden tab) must not skip days
      const elapsed = Math.min(MAX_FRAME_MS, now - before)
      before = now

      // The page moved the day itself (not through setDay below): go there
      if (dayRef.current !== seen && dayRef.current !== reported) {
        playhead = anchor = reported = Math.min(last, dayRef.current)
      }
      seen = dayRef.current

      // How far the playhead may go: up to the last field in an unbroken
      // run of loaded ones, starting with the one it is on.
      const wanted = Math.min(last, playhead + elapsed * daysPerMs)
      const from = keyAtOrBefore(playhead)
      let limit = playhead
      let found = field(from)
      if (found === "error") return stop()
      if (found) {
        let reach = from
        while (reach < last && reach < wanted) {
          const next = field(keyAfter(reach))
          if (next === "error") return stop()
          if (!next) break
          reach = keyAfter(reach)
        }
        limit = Math.max(playhead, reach)
      }
      playhead = Math.min(wanted, limit)
      const holding = playhead < wanted
      if (holding !== wasWaiting) {
        wasWaiting = holding
        setWaiting(holding)
      }

      // Ask for what comes next before it is needed
      if (frames) {
        frames.prefetch(
          variable,
          playhead,
          playhead + Math.max(31, daysPerMs * 1000 * LOOKAHEAD_S)
        )
      }
      for (let i = 1, d = from; i <= DAYS_AHEAD && d < last; i++) {
        d = keyAfter(d)
        if (!frames?.has(variable, d)) peekDay(variable, d, true)
      }

      const base = keyAtOrBefore(playhead)
      if (base !== from) found = field(base)
      if (found && found !== "error") {
        const next = base < last ? keyAfter(base) : base
        const blend = next > base ? (playhead - base) / (next - base) : 0
        const nextField = next > base ? field(next) : null
        const valuesNext = nextField && nextField !== "error" ? nextField : null
        const nearer = blend >= 0.5 && valuesNext ? next : base
        const frame: Shown = {
          day: nearer,
          variable,
          values: found,
          valuesNext,
          blend: valuesNext ? blend : 0,
          settle: nearer === base ? found : (valuesNext ?? found),
          source: frames?.has(variable, base) ? "frames" : "days",
        }
        if (
          !previous ||
          previous.values !== frame.values ||
          previous.valuesNext !== frame.valuesNext ||
          previous.blend !== frame.blend ||
          previous.day !== frame.day
        ) {
          previous = frame
          setShown(frame)
        }
        if (nearer !== reported) {
          reported = nearer
          setDay(nearer)
        }
      }

      if (playhead >= last) return stop()
      raf = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(raf)
  }, [playing, frames, variable, stepDays, dayCount, setDay, setPlaying])

  // What playback last drew, if it is the day the page is on
  const current = shown && shown.day === day ? shown : null
  const key = `${variable}/${day}`
  // The day the full-resolution field on screen is for (it may still be
  // the one before while a new day loads)
  const loadedDay = full.loadedKey ? Number(full.loadedKey.split("/")[1]) : day

  if (playing) {
    return {
      /** The field to draw (null before anything has loaded) */
      values: current?.values ?? full.values,
      /** The field to blend towards, `blend` (0..1) of the way */
      valuesNext: current?.valuesNext ?? null,
      blend: current?.blend ?? 0,
      /** The day `values` is nearest to, for labels and readouts */
      shownDay: current ? day : loadedDay,
      /** Playing: holding for data. Paused: the full-resolution day is loading */
      isLoading: waiting || !current,
      error: null as string | null,
      /** What playback draws from: month files, whole days, or nothing yet */
      source: current?.source ?? null,
    }
  }

  // Stopped: playback's last field stays until the full-resolution day is in
  const settling =
    current && current.variable === variable && full.loadedKey !== key
  return {
    values: settling ? current.settle : full.values,
    valuesNext: null,
    blend: 0,
    shownDay: settling ? day : loadedDay,
    isLoading: full.isLoading,
    error: full.error,
    source: null,
  }
}
