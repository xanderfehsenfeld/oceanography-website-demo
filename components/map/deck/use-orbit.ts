import { useEffect, useEffectEvent, type RefObject } from "react"

/** Degrees a second: once round in two minutes */
const SPEED = 3
/** After a stall it goes on from where it was, without a jump */
const LONGEST_FRAME_MS = 100

/** The camera's bearing after a while of turning, from -180 to 180 */
export const turned = (bearing: number, ms: number) =>
  ((((bearing + (ms / 1000) * SPEED + 180) % 360) + 360) % 360) - 180

/**
 * Turns the camera slowly round the middle of the map, only while the map is
 * in view: `turn` is called every frame with the time that has passed.
 */
export function useOrbit(
  isActive: boolean,
  map: RefObject<HTMLElement | null>,
  turn: (ms: number) => void
) {
  const onTurn = useEffectEvent(turn)
  useEffect(() => {
    if (!isActive || !map.current) return
    let request = 0
    let before = 0
    const step = (now: number) => {
      if (before) onTurn(Math.min(LONGEST_FRAME_MS, Math.max(0, now - before)))
      before = now
      request = requestAnimationFrame(step)
    }
    const seen = new IntersectionObserver(([entry]) => {
      cancelAnimationFrame(request)
      before = 0
      if (entry.isIntersecting) request = requestAnimationFrame(step)
    })
    seen.observe(map.current)
    return () => {
      seen.disconnect()
      cancelAnimationFrame(request)
    }
  }, [isActive, map])
}
