import { useEffect, useState } from "react"

/**
 * Seconds elapsed, updated every animation frame while `active` is true.
 * Returns a frozen value (no re-renders) while inactive.
 */
export function useAnimationSeconds(active: boolean) {
  const [seconds, setSeconds] = useState(0)

  useEffect(() => {
    if (!active) return
    let raf = 0
    const start = performance.now() - seconds * 1000
    const tick = (now: number) => {
      setSeconds((now - start) / 1000)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active])

  return seconds
}
