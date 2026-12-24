"use client"

import {
  useEffect,
  useEffectEvent,
  useRef,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react"
import { animate, useMotionValue } from "motion/react"
import * as motion from "motion/react-client"

import { useReducedMotion } from "@/app/interactive/ocean/_shared/useReducedMotion"

/** Where the drawer rests, from low to high */
export const RESTS = ["low", "half", "full"] as const
export type Rest = (typeof RESTS)[number]

/** The handle and the heading, px */
export const LOW_PX = 60
const SHARE = { half: 0.55, full: 0.94 }
/** Flicked faster than this it goes on to the next rest, px/ms */
const FLICK = 0.4
/** A finger that has moved less than this may still only tap */
const TAP_PX = 6

export const heightOf = (rest: Rest, room: number) =>
  rest === "low" ? LOW_PX : Math.max(LOW_PX, Math.round(room * SHARE[rest]))

/** Where it goes when it is let go of at a height, with a speed upwards */
export function restAt(height: number, speed: number, room: number): Rest {
  const heights = RESTS.map((rest) => heightOf(rest, room))
  if (speed > FLICK)
    return RESTS[heights.findIndex((h) => h > height)] ?? "full"
  if (speed < -FLICK)
    return RESTS[heights.findLastIndex((h) => h < height)] ?? "low"
  const far = heights.map((h) => Math.abs(h - height))
  return RESTS[far.indexOf(Math.min(...far))]
}

/** Only the text itself is scrolled, and not what it is in */
function showPressed(drawer: Element | null) {
  const list = drawer?.querySelector<HTMLElement>("[data-answers]")
  const phrase = list?.querySelector("[aria-pressed=true]")
  // Not away from a question that was just asked
  if (!list || !phrase || list.dataset.pinned) return
  const [seen, at] = [list, phrase].map((el) => el.getBoundingClientRect())
  if (at.top < seen.top) list.scrollTop -= seen.top - at.top
  else if (at.bottom > seen.bottom) list.scrollTop += at.bottom - seen.bottom
}

/**
 * On a phone the answers are a drawer over the map: pulled up to read, and
 * down to see the map. By its handle or by the text itself, which scrolls
 * once the drawer is all the way up.
 */
export default function AnswersDrawer({
  rest,
  onRest,
  room,
  isHidden = false,
  children,
}: {
  rest: Rest
  onRest: (rest: Rest) => void
  /** Height of what it lies over, px */
  room: number
  /** Out of the way for now: it comes back as it was */
  isHidden?: boolean
  children: ReactNode
}) {
  const reducedMotion = useReducedMotion()
  const root = useRef<HTMLDivElement>(null)
  const height = useMotionValue(heightOf(rest, room))
  const drag = useRef<{
    y: number
    from: number
    last: { y: number; at: number }
    speed: number
  } | null>(null)

  const settle = (to: Rest) => {
    const gliding = animate(height, heightOf(to, room), {
      duration: reducedMotion ? 0 : 0.3,
      ease: "easeOut",
    })
    // The phrase whose map it made way for stays in sight
    if (to === "half") void gliding.then(() => showPressed(root.current))
    return () => gliding.stop()
  }
  const settleAt = useEffectEvent(settle)
  useEffect(() => settleAt(rest), [rest, room])

  const begin = (y: number, at: number) => {
    height.stop()
    drag.current = { y, from: height.get(), last: { y, at }, speed: 0 }
  }
  const move = (y: number, at: number) => {
    const now = drag.current
    if (!now) return
    const most = heightOf("full", room)
    height.set(Math.min(most, Math.max(LOW_PX, now.from + now.y - y)))
    if (at > now.last.at) now.speed = (now.last.y - y) / (at - now.last.at)
    now.last = { y, at }
  }
  const end = (at: number) => {
    const now = drag.current
    drag.current = null
    if (!now) return
    // Held still before it is let go of: no flick
    const speed = at - now.last.at > 80 ? 0 : now.speed
    const to = restAt(height.get(), speed, room)
    if (to === rest) settle(to)
    else onRest(to)
  }

  // By the text: listened to here, as React's own touch listeners cannot keep
  // the text from scrolling
  const touch = useEffectEvent((event: TouchEvent, start: Touch | null) => {
    const { clientX: x, clientY: y } = event.touches[0]
    if (!drag.current) {
      if (!start) return false
      const [dx, dy] = [x - start.clientX, y - start.clientY]
      if (Math.hypot(dx, dy) < TAP_PX) return null
      const list = (event.target as Element).closest("[data-answers]")
      const pulls =
        Math.abs(dy) > Math.abs(dx) &&
        (!list || (dy < 0 ? rest !== "full" : list.scrollTop <= 0))
      if (!pulls) return false
      begin(y, event.timeStamp)
    }
    // It can no longer be stopped once the text scrolls
    if (event.cancelable) event.preventDefault()
    move(y, event.timeStamp)
    return true
  })
  const letGo = useEffectEvent((event: TouchEvent) => end(event.timeStamp))
  useEffect(() => {
    const element = root.current
    if (!element) return
    let start: Touch | null = null
    const onStart = (event: TouchEvent) => {
      const isHandle = (event.target as Element).closest("[data-handle]")
      start = event.touches.length === 1 && !isHandle ? event.touches[0] : null
    }
    const onMove = (event: TouchEvent) => {
      // The text scrolls: it does so until the finger is lifted
      if (start && touch(event, start) === false) start = null
    }
    const onEnd = (event: TouchEvent) => {
      if (start) letGo(event)
      start = null
    }
    element.addEventListener("touchstart", onStart, { passive: true })
    element.addEventListener("touchmove", onMove, { passive: false })
    element.addEventListener("touchend", onEnd)
    element.addEventListener("touchcancel", onEnd)
    return () => {
      element.removeEventListener("touchstart", onStart)
      element.removeEventListener("touchmove", onMove)
      element.removeEventListener("touchend", onEnd)
      element.removeEventListener("touchcancel", onEnd)
    }
  }, [])

  // By the handle: a mouse too, on a narrow window
  const pressed = useRef<number | null>(null)
  const step = (by: number) => {
    const to = RESTS[RESTS.indexOf(rest) + by]
    if (to) onRest(to)
  }
  const handle = {
    onPointerDown: (event: PointerEvent) => {
      event.currentTarget.setPointerCapture?.(event.pointerId)
      pressed.current = event.clientY
      begin(event.clientY, event.timeStamp)
    },
    onPointerMove: (event: PointerEvent) =>
      move(event.clientY, event.timeStamp),
    onPointerUp: (event: PointerEvent) => {
      const moved = Math.abs(event.clientY - (pressed.current ?? event.clientY))
      if (moved < TAP_PX) drag.current = null
      else {
        pressed.current = null
        end(event.timeStamp)
      }
    },
    onPointerCancel: (event: PointerEvent) => end(event.timeStamp),
    onClick: () => {
      // The end of a drag is a click too
      const wasDragged = pressed.current === null
      pressed.current = null
      if (!wasDragged) step(rest === "full" ? -1 : 1)
    },
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault()
        step(rest === "full" ? -1 : 1)
      }
      if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return
      event.preventDefault()
      step(event.key === "ArrowUp" ? 1 : -1)
    },
  }

  return (
    <motion.div
      ref={root}
      data-testid="answers-drawer"
      data-rest={rest}
      className={`map-surface absolute inset-x-0 bottom-0 z-30 flex flex-col overflow-hidden rounded-t-2xl border-t shadow-[0_-4px_16px_rgb(0_0_0/0.2)] transition-[opacity,visibility] duration-200 motion-reduce:transition-none ${isHidden ? "invisible opacity-0" : ""}`}
      style={{ height }}
    >
      <button
        type="button"
        data-handle
        aria-label={
          rest === "full" ? "Show more of the map" : "Show more of the answers"
        }
        aria-expanded={rest !== "low"}
        className="flex h-6 w-full shrink-0 cursor-grab touch-none items-center justify-center focus-visible:ring-2 focus-visible:ring-map-panel-ring focus-visible:outline-none focus-visible:ring-inset"
        {...handle}
      >
        <span
          aria-hidden
          className="h-1.5 w-10 rounded-full bg-current opacity-35"
        />
      </button>
      <div className="min-h-0 flex-1">{children}</div>
    </motion.div>
  )
}
