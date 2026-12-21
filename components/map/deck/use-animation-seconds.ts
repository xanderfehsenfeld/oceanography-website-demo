import { useEffect, useEffectEvent, useState } from "react"

/**
 * Seconds elapsed, updated every animation frame while `active` is true.
 * Returns a frozen value (no re-renders) while inactive.
 */
export function useAnimationSeconds(active: boolean) {
  const [seconds, setSeconds] = useState(0)
  const readSeconds = useEffectEvent(() => seconds)

  useEffect(() => {
    if (!active) return
    let raf = 0
    const start = performance.now() - readSeconds() * 1000
    const tick = (now: number) => {
      setSeconds((now - start) / 1000)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [active])

  return seconds
}
