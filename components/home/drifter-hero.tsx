"use client"

import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
} from "react"
import Image from "next/image"
import heroMap from "@/public/home/hero.json"
import { LuPause, LuPlay } from "react-icons/lu"

import { buildDrift, driftAt, formatHour, type Drift } from "@/lib/home/drift"
import { cn } from "@/lib/utils"
import type { Track } from "@/app/interactive/trackBuffer"

/** Forecast hours shown in a second */
const HOURS_PER_SECOND = 2
/** How long a drifter's tail is */
const TAIL_HOURS = 4
/** Points along a tail, and shades from its end to its head */
const TAIL_POINTS = 8
const FADE_HOURS = 1.5
/** Puget Sound is at the right of the picture: narrow windows show that part */
const FOCUS_X = 0.7
const FOCUS_Y = 0.5
const INKS = {
  light: { track: "14 108 138", tail: "12 104 134", head: "#0b5f7d" },
  dark: { track: "120 190 235", tail: "140 205 245", head: "#dff3ff" },
}

interface Forecast {
  drift: Drift
  hours: string[]
}

async function loadForecast(): Promise<Forecast> {
  const get = async (file: string) => {
    const response = await fetch(`/api/liveocean-web/${file}`)
    if (!response.ok) throw new Error(`${response.status} for ${file}`)
    return response.json()
  }
  const [tracks, times] = await Promise.all([
    get("PS_tracks.json") as Promise<Track[]>,
    get("PS_times.json") as Promise<{ t: string[] }[]>,
  ])
  return {
    drift: buildDrift(tracks, heroMap),
    hours: times[0].t.map(formatHour),
  }
}

/**
 * The part of the picture that shows, as `object-fit: cover` puts it: scale
 * and offset from the picture's pixels to the box's.
 */
function coverFit(width: number, height: number, focusX: number) {
  const scale = Math.max(width / heroMap.width, height / heroMap.height)
  return {
    scale,
    x: (width - heroMap.width * scale) * focusX,
    y: (height - heroMap.height * scale) * FOCUS_Y,
  }
}
/** All the paths, faint: where they run together the water's routes show */
function paintPaths(
  canvas: HTMLCanvasElement,
  drift: Drift,
  fit: Fit,
  ink: Ink
) {
  const paint = canvas.getContext("2d")
  if (!paint) return
  paint.setTransform(fit.ratio, 0, 0, fit.ratio, 0, 0)
  paint.clearRect(0, 0, fit.width, fit.height)
  paint.lineWidth = 1
  paint.strokeStyle = `rgb(${ink.track} / 0.09)`
  const { drifters, steps, xy } = drift
  for (let d = 0; d < drifters; d++) {
    paint.beginPath()
    for (let s = 0; s < steps; s++) {
      const i = (d * steps + s) * 2
      paint.lineTo(xy[i] * fit.scale + fit.x, xy[i + 1] * fit.scale + fit.y)
    }
    paint.stroke()
  }
}

type Ink = (typeof INKS)["dark"]
interface Fit {
  width: number
  height: number
  ratio: number
  scale: number
  x: number
  y: number
}

function paintDrifters(
  paint: CanvasRenderingContext2D,
  drift: Drift,
  time: number,
  fit: Fit,
  ink: Ink
) {
  const { drifters, steps } = drift
  // The end of the forecast fades into its start
  const strength = Math.min(
    1,
    time / FADE_HOURS,
    (steps - 1 - time) / FADE_HOURS
  )
  if (strength <= 0) return
  const points = new Float32Array(drifters * TAIL_POINTS * 2)
  for (let d = 0; d < drifters; d++)
    for (let k = 0; k < TAIL_POINTS; k++) {
      const at = Math.max(0, time - (TAIL_HOURS * k) / (TAIL_POINTS - 1))
      const i = (d * TAIL_POINTS + k) * 2
      points[i] = driftAt(drift, d, at, 0) * fit.scale + fit.x
      points[i + 1] = driftAt(drift, d, at, 1) * fit.scale + fit.y
    }

  // One path for each shade, not one for each drifter: 2,000 are drawn in a
  // few milliseconds
  paint.lineCap = "round"
  paint.lineWidth = 1.6
  for (let k = TAIL_POINTS - 1; k > 0; k--) {
    paint.strokeStyle = `rgb(${ink.tail} / ${(strength * 0.75 * (1 - (k - 1) / TAIL_POINTS)).toFixed(3)})`
    paint.beginPath()
    for (let d = 0; d < drifters; d++) {
      const i = (d * TAIL_POINTS + k) * 2
      paint.moveTo(points[i], points[i + 1])
      paint.lineTo(points[i - 2], points[i - 1])
    }
    paint.stroke()
  }

  paint.globalAlpha = strength
  paint.fillStyle = ink.head
  paint.beginPath()
  const radius = 1.7
  for (let d = 0; d < drifters; d++) {
    const i = d * TAIL_POINTS * 2
    paint.moveTo(points[i] + radius, points[i + 1])
    paint.arc(points[i], points[i + 1], radius, 0, Math.PI * 2)
  }
  paint.fill()
  paint.globalAlpha = 1
}

/**
 * The home page's opening picture: today's simulated drifters moving through
 * Puget Sound. The map is a picture of the site's own (`pnpm run home:media
 * hero`), so the page needs none of the map's code; the drifters are the
 * day's forecast, straight from the LiveOcean group's bucket. Without them
 * (offline, data saving) the map still stands.
 */
/** The picture's height: the window's, less the bar at the top */
const HEIGHT = {
  min: "min-h-[max(38rem,calc(100svh-4rem))]",
  fixed: "h-[max(38rem,calc(100svh-4rem))]",
}

export function DrifterHero({
  children,
  className,
}: {
  /** What stands on the picture */
  children: ReactNode
  className?: string
}) {
  const box = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const pathsCanvas = useRef<HTMLCanvasElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [forecast, setForecast] = useState<Forecast | null>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [hour, setHour] = useState(0)
  /** Not state: it changes every frame, the page does not */
  const time = useRef(0)
  const fit = useRef<Fit | null>(null)

  useEffect(() => {
    const { connection } = navigator as {
      connection?: { saveData?: boolean }
    }
    if (connection?.saveData) return
    let isStale = false
    // After the page itself: the picture is there meanwhile
    const timer = window.setTimeout(async () => {
      try {
        const loaded = await loadForecast()
        if (isStale || loaded.drift.steps < 2) return
        const isStill = window.matchMedia(
          "(prefers-reduced-motion: reduce)"
        ).matches
        time.current = isStill ? 24 : 0
        setHour(Math.round(time.current))
        setForecast(loaded)
        setIsPlaying(!isStill)
      } catch (error) {
        console.warn("The home page shows no drifters.", error)
      }
    }, 200)
    return () => {
      isStale = true
      window.clearTimeout(timer)
    }
  }, [])

  const draw = useEffectEvent(() => {
    const paint = canvas.current?.getContext("2d")
    const at = fit.current
    if (!paint || !at || !forecast) return
    paint.setTransform(at.ratio, 0, 0, at.ratio, 0, 0)
    paint.clearRect(0, 0, at.width, at.height)
    const isDark = document.documentElement.classList.contains("dark")
    paintDrifters(
      paint,
      forecast.drift,
      time.current,
      at,
      isDark ? INKS.dark : INKS.light
    )
  })

  const layOut = useEffectEvent(() => {
    const element = stage.current
    if (!element || !forecast || !pathsCanvas.current || !canvas.current) return
    const { width, height } = element.getBoundingClientRect()
    const ratio = Math.min(2, window.devicePixelRatio || 1)
    for (const c of [pathsCanvas.current, canvas.current]) {
      c.width = Math.round(width * ratio)
      c.height = Math.round(height * ratio)
    }
    fit.current = { width, height, ratio, ...coverFit(width, height, FOCUS_X) }
    const isDark = document.documentElement.classList.contains("dark")
    paintPaths(
      pathsCanvas.current,
      forecast.drift,
      fit.current,
      isDark ? INKS.dark : INKS.light
    )
    draw()
  })

  // Sizes, and the colours of the theme
  useEffect(() => {
    if (!forecast || !stage.current) return
    const resize = new ResizeObserver(() => layOut())
    resize.observe(stage.current)
    const theme = new MutationObserver(() => layOut())
    theme.observe(document.documentElement, { attributeFilter: ["class"] })
    return () => {
      resize.disconnect()
      theme.disconnect()
    }
  }, [forecast])

  // Playback, only while the picture can be seen
  useEffect(() => {
    if (!forecast || !isPlaying || !box.current) return
    const end = forecast.drift.steps - 1
    let request = 0
    let before = 0
    const step = (now: number) => {
      const passed = before ? Math.min(100, now - before) : 0
      before = now
      time.current = (time.current + (passed / 1000) * HOURS_PER_SECOND) % end
      setHour(Math.round(time.current))
      draw()
      request = requestAnimationFrame(step)
    }
    const seen = new IntersectionObserver(([entry]) => {
      cancelAnimationFrame(request)
      before = 0
      if (entry.isIntersecting) request = requestAnimationFrame(step)
    })
    seen.observe(box.current)
    return () => {
      seen.disconnect()
      cancelAnimationFrame(request)
    }
  }, [forecast, isPlaying])

  const canvasClass = cn(
    "absolute inset-0 size-full transition-opacity duration-1000",
    forecast ? "opacity-100" : "opacity-0"
  )

  return (
    <div
      ref={box}
      data-testid="drifter-hero"
      className={cn("relative isolate", HEIGHT.min, className)}
    >
      {/* As tall as the window, however tall the words in front grow: what
          opens in them goes on down the page and the map stays put */}
      <div
        ref={stage}
        className={cn(
          "absolute inset-x-0 top-0 -z-10 overflow-hidden bg-muted",
          HEIGHT.fixed
        )}
      >
        <div
          aria-hidden
          className="absolute inset-0"
          style={{ "--focus": `${FOCUS_X * 100}% ${FOCUS_Y * 100}%` } as never}
        >
          <Image
            src="/home/hero-light.webp"
            alt=""
            fill
            sizes="100vw"
            // Not eager: that would load the other theme's as well
            loading="lazy"
            fetchPriority="high"
            className="object-cover object-(--focus) dark:hidden"
          />
          <Image
            src="/home/hero-dark.webp"
            alt=""
            fill
            sizes="100vw"
            // Not eager: that would load the other theme's as well
            loading="lazy"
            fetchPriority="high"
            className="hidden object-cover object-(--focus) dark:block"
          />
          <canvas ref={pathsCanvas} className={canvasClass} />
          <canvas ref={canvas} className={canvasClass} />
          {/* Under the words, so they read on any part of the map */}
          <div className="absolute inset-0 bg-linear-to-t from-(--page) from-5% via-(--page)/70 via-45% to-transparent to-75% md:bg-linear-to-r md:from-(--page)/90 md:from-0% md:via-(--page)/55 md:via-35% md:to-transparent md:to-60%" />
          {/* Into the page below, which the words may run on to */}
          <div className="absolute inset-x-0 bottom-0 h-24 bg-linear-to-t from-(--page) to-transparent max-md:hidden" />
        </div>
      </div>

      {forecast && (
        // In front of the words, kept to the picture's height
        <div
          className={cn(
            "pointer-events-none absolute inset-x-0 top-0 z-10",
            HEIGHT.fixed
          )}
        >
          <div className="map-surface pointer-events-auto absolute top-3 right-3 flex items-center gap-3 rounded-lg border py-1.5 pr-3 pl-1.5 text-sm md:top-auto md:right-4 md:bottom-4 lg:right-8 lg:bottom-6">
            <button
              type="button"
              onClick={() => setIsPlaying((was) => !was)}
              aria-label={
                isPlaying ? "Pause the drifters" : "Play the drifters"
              }
              className="grid size-9 cursor-pointer place-items-center rounded-md hover:bg-map-panel-hover"
            >
              {isPlaying ? (
                <LuPause className="size-4 fill-current" />
              ) : (
                <LuPlay className="size-4 fill-current" />
              )}
            </button>
            <p>
              <span className="block font-semibold tabular-nums">
                {forecast.hours[hour]}
              </span>
              <span className="block text-xs text-muted-foreground">
                {forecast.drift.drifters.toLocaleString("en-US")} simulated
                drifters, latest forecast
              </span>
            </p>
          </div>
        </div>
      )}

      {children}
    </div>
  )
}
