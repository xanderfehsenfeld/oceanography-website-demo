"use client"

import { useCallback, useEffect, useRef, useState } from "react"

/**
 * A page's one clock, in months. Paused, the month is whatever the page
 * says (usually the one in its URL). Playing, a fractional playhead
 * advances on every animation frame, so the page can blend between the
 * stored months instead of stepping; reaching the end, or `goTo`, stops it.
 */
export function useMonthClock({
  month,
  monthCount,
  monthMs,
  onChange,
}: {
  /** the month shown while paused */
  month: number
  monthCount: number
  /** how long each month takes while playing */
  monthMs: number
  /** called with the month to settle on; must be stable between renders */
  onChange: (month: number) => void
}) {
  const [playhead, setPlayhead] = useState<number | null>(null)
  const playheadRef = useRef(0)
  const playing = playhead !== null
  const last = monthCount - 1

  const goTo = useCallback(
    (index: number) => {
      setPlayhead(null)
      onChange(Math.min(last, Math.max(0, index)))
    },
    [onChange, last]
  )

  useEffect(() => {
    if (!playing) return
    let before = performance.now()
    let frame = requestAnimationFrame(function tick(now) {
      // A long gap (a hidden tab) shouldn't skip months
      const next = playheadRef.current + Math.min(100, now - before) / monthMs
      before = now
      if (next >= last) {
        goTo(last)
        return
      }
      playheadRef.current = next
      setPlayhead(next)
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [playing, last, monthMs, goTo])

  const shownMonth = playing ? Math.min(last, Math.round(playhead)) : month
  const baseMonth = playing ? Math.min(last, Math.floor(playhead)) : month

  const toggle = () => {
    if (playing) return goTo(shownMonth)
    playheadRef.current = month >= last ? 0 : month
    setPlayhead(playheadRef.current)
  }

  return {
    playing,
    /** the month to name in labels and readouts */
    shownMonth,
    /** draw this month blended `blend` of the way to the next */
    baseMonth,
    blend: playing && baseMonth < last ? playhead - baseMonth : 0,
    goTo,
    toggle,
  }
}
