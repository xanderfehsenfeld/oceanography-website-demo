"use client"

import { useCallback, useEffect, useEffectEvent, useState } from "react"

/**
 * A page's one clock, in months (or years: any whole steps). Paused, the
 * month is whatever the page says (usually the one in its URL). Playing, a
 * fractional playhead advances on every animation frame, so the page can
 * blend between the stored months instead of stepping. It goes round: after
 * the last month comes the first. `goTo` stops it.
 *
 * `autoplay` starts it once, the first time it is true: pages pass it when
 * their data is ready, the link did not ask for a particular time and the
 * reader has not asked for reduced motion.
 */
export function useMonthClock({
  month,
  monthCount,
  monthMs,
  onChange,
  autoplay = false,
}: {
  /** the month shown while paused */
  month: number
  monthCount: number
  /** how long each month takes while playing */
  monthMs: number
  /** called with the month to settle on; must be stable between renders */
  onChange: (month: number) => void
  autoplay?: boolean
}) {
  const [playhead, setPlayhead] = useState<number | null>(null)
  const playing = playhead !== null
  const last = monthCount - 1

  const goTo = useCallback(
    (index: number) => {
      setPlayhead(null)
      onChange(Math.min(last, Math.max(0, index)))
    },
    [onChange, last]
  )

  const readPlayhead = useEffectEvent(() => playhead ?? month)
  useEffect(() => {
    if (!playing) return
    let at = readPlayhead()
    let before = performance.now()
    let frame = 0
    const tick = (now: number) => {
      // A long gap (a hidden tab) shouldn't skip months
      at += Math.min(100, now - before) / monthMs
      before = now
      // The last month is held for its full time, then the first follows
      if (at >= last + 1) at = 0
      setPlayhead(at)
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing, last, monthMs])

  const shownMonth = playing ? Math.min(last, Math.round(playhead)) : month
  const baseMonth = playing ? Math.min(last, Math.floor(playhead)) : month

  const toggle = () => (playing ? goTo(shownMonth) : setPlayhead(month))

  const [autoplayed, setAutoplayed] = useState(false)
  if (autoplay && !autoplayed) {
    setAutoplayed(true)
    setPlayhead(month)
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
