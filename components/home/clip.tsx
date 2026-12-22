"use client"

import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import Image from "next/image"
import { LuPlay } from "react-icons/lu"

import { cn } from "@/lib/utils"

const isDark = () => document.documentElement.classList.contains("dark")
const prefersStill = () =>
  window.matchMedia("(prefers-reduced-motion: reduce)").matches ||
  (navigator as { connection?: { saveData?: boolean } }).connection
    ?.saveData === true

const noChange = () => () => undefined
/** Whether there is no pointer that can hover: false on the server */
const useTouchOnly = () =>
  useSyncExternalStore(
    noChange,
    () => window.matchMedia?.("(hover: none)").matches ?? false,
    () => false
  )

/**
 * A still picture that becomes a short, silent, looping film while its card
 * is pointed at or has the keyboard focus. On a touch screen it plays while
 * it is in the middle of the screen. Nothing but the picture is loaded until
 * then. With `reduced motion` or data saving on it stays still.
 *
 * It listens on its nearest `[data-clip-card]`, so all of the card counts.
 */
export function Clip({
  poster,
  film,
  sizes,
  className,
  imageClassName,
  playing: forced,
  eager = false,
}: {
  /** One picture, or one for each theme */
  poster: string | { light: string; dark: string }
  /** The same for the film; without one the picture stays */
  film?: string | { light: string; dark: string }
  sizes: string
  className?: string
  imageClassName?: string
  /** Decided by the parent instead of by the pointer */
  playing?: boolean
  eager?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const video = useRef<HTMLVideoElement>(null)
  const [source, setSource] = useState<string | null>(null)
  const [isShown, setIsShown] = useState(false)
  const isTouch = useTouchOnly()

  const start = useEffectEvent(() => {
    if (!film || (forced === undefined && prefersStill())) return
    setSource(
      typeof film === "string" ? film : isDark() ? film.dark : film.light
    )
    // Refused while it loads or when the browser saves power: the picture
    // stays, which is fine
    video.current?.play()?.catch(() => undefined)
  })
  const stop = useEffectEvent(() => {
    video.current?.pause()
    setIsShown(false)
  })

  useEffect(() => {
    if (forced === undefined) return
    if (forced) start()
    else video.current?.pause()
  }, [forced])

  useEffect(() => {
    const card = ref.current?.closest<HTMLElement>("[data-clip-card]")
    if (!card || forced !== undefined) return
    if (isTouch) {
      const observer = new IntersectionObserver(
        ([entry]) => (entry.isIntersecting ? start() : stop()),
        // a band across the middle of the screen
        { rootMargin: "-35% 0px -35% 0px" }
      )
      observer.observe(card)
      return () => observer.disconnect()
    }
    const enter = () => start()
    const leave = () => stop()
    card.addEventListener("pointerenter", enter)
    card.addEventListener("pointerleave", leave)
    card.addEventListener("focusin", enter)
    card.addEventListener("focusout", leave)
    return () => {
      card.removeEventListener("pointerenter", enter)
      card.removeEventListener("pointerleave", leave)
      card.removeEventListener("focusin", enter)
      card.removeEventListener("focusout", leave)
    }
  }, [isTouch, forced])

  const pictures =
    typeof poster === "string"
      ? [{ src: poster, theme: "" }]
      : [
          { src: poster.light, theme: "dark:hidden" },
          { src: poster.dark, theme: "hidden dark:block" },
        ]

  return (
    <div
      ref={ref}
      className={cn("relative isolate overflow-hidden bg-muted", className)}
    >
      {pictures.map(({ src, theme }) => (
        <Image
          key={src}
          src={src}
          alt=""
          fill
          sizes={sizes}
          loading={eager ? "eager" : "lazy"}
          className={cn("object-cover", theme, imageClassName)}
        />
      ))}
      {film && source && (
        <video
          ref={video}
          src={source}
          muted
          loop
          playsInline
          autoPlay
          aria-hidden
          tabIndex={-1}
          onPlaying={() => setIsShown(true)}
          className={cn(
            "absolute inset-0 size-full object-cover transition-opacity duration-300",
            isShown ? "opacity-100" : "opacity-0",
            imageClassName
          )}
        />
      )}
      {film && forced === undefined && !isTouch && (
        <span
          aria-hidden
          className={cn(
            "map-surface absolute right-2 bottom-2 grid size-7 place-items-center rounded-full border transition-opacity duration-300 motion-reduce:hidden",
            isShown && "opacity-0"
          )}
        >
          <LuPlay className="size-3 translate-x-px fill-current" />
        </span>
      )}
    </div>
  )
}
