"use client"

import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  type ReactNode,
} from "react"
import Link from "next/link"
import { YEAR_TEXT } from "@/settings/home-year"
import { LuArrowRight } from "react-icons/lu"

import { chapterFrames, dayLabel, framePosition } from "./year-frames"

/** How quickly the picture catches up with the scrolling: 1 is at once */
const CATCH_UP = 0.18
/** The coast is near the middle: narrow windows show that part */
const FOCUS_X = 0.5

function drawCover(
  paint: CanvasRenderingContext2D,
  image: HTMLImageElement,
  alpha: number
) {
  const { width, height } = paint.canvas
  const scale = Math.max(
    width / image.naturalWidth,
    height / image.naturalHeight
  )
  const w = image.naturalWidth * scale
  const h = image.naturalHeight * scale
  paint.globalAlpha = alpha
  paint.drawImage(image, (width - w) * FOCUS_X, (height - h) / 2, w, h)
}

/**
 * A year of the model, moved by scrolling: a map that stays in the window
 * while the chapters pass over it. The map is a row of pictures of the
 * site's own tools (`pnpm run home:media year`), and two neighbours are
 * blended, as the tools do between days. Always dark, in both themes.
 *
 * The words are ordinary text in the page: without scripts, or with a screen
 * reader, it is an article with a picture behind it.
 */
export function YearStory({
  opening,
  ramps,
}: {
  /** What stands on the first picture */
  opening: ReactNode
  /** The colour scale of each chapter, as CSS */
  ramps: Record<string, string>
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const date = useRef<HTMLParagraphElement>(null)
  const bar = useRef<HTMLDivElement>(null)
  const stage = useRef<HTMLDivElement>(null)
  const chapters = useRef<HTMLDivElement>(null)
  const frames = useMemo(
    () => YEAR_TEXT.flatMap(({ id, dates }) => chapterFrames(id, dates)),
    []
  )
  const images = useRef<(HTMLImageElement | null)[]>([])
  /** The picture shown, in fractions; follows the scroll */
  const shown = useRef(-1)

  const target = () => {
    const boxes = [...(chapters.current?.children ?? [])].map((chapter) =>
      chapter.getBoundingClientRect()
    )
    return framePosition(
      boxes,
      YEAR_TEXT.map(({ dates }) => dates.length),
      window.innerHeight * 0.55
    )
  }

  const paintAt = (position: number) => {
    const paint = canvas.current?.getContext("2d")
    if (!paint) return
    const i = Math.floor(position)
    const from = images.current[i]
    const to = images.current[Math.min(frames.length - 1, i + 1)]
    if (from) drawCover(paint, from, 1)
    if (to && position > i) drawCover(paint, to, from ? position - i : 1)
    if (date.current) date.current.textContent = dayLabel(frames, position)
    if (bar.current)
      bar.current.style.transform = `scaleX(${position / (frames.length - 1)})`
  }

  /** One step towards where the reader is; false once there */
  const follow = useEffectEvent(() => {
    const goal = target()
    const isStill = window.matchMedia(
      "(prefers-reduced-motion: reduce)"
    ).matches
    // Without motion: one picture at a time, no fading through the days
    if (isStill) shown.current = Math.round(goal)
    else if (shown.current < 0) shown.current = goal
    else shown.current += (goal - shown.current) * CATCH_UP
    if (Math.abs(goal - shown.current) < 0.002) shown.current = goal
    paintAt(shown.current)
    return !isStill && shown.current !== goal
  })

  useEffect(() => {
    let isStale = false
    let request = 0
    const onMove = () => {
      request ||= requestAnimationFrame(() => {
        request = 0
        if (follow()) onMove()
      })
    }

    const load = (i: number) =>
      new Promise<void>((resolve) => {
        const image = new window.Image()
        image.onload = async () => {
          // Decoded now, not in the middle of a scroll
          await image.decode().catch(() => null)
          if (!isStale) {
            images.current[i] = image
            onMove()
          }
          resolve()
        }
        image.onerror = () => resolve()
        image.src = frames[i].src
      })
    // In order, a few at a time: the reader starts at the first
    const run = async () => {
      for (let i = 0; i < frames.length && !isStale; i += 4)
        await Promise.all(frames.slice(i, i + 4).map((_, k) => load(i + k)))
    }
    run()

    const resize = new ResizeObserver(([entry]) => {
      const element = canvas.current
      if (!element) return
      const ratio = Math.min(1.5, window.devicePixelRatio || 1)
      element.width = Math.round(entry.contentRect.width * ratio)
      element.height = Math.round(entry.contentRect.height * ratio)
      onMove()
    })
    if (stage.current) resize.observe(stage.current)
    window.addEventListener("scroll", onMove, { passive: true })
    return () => {
      isStale = true
      resize.disconnect()
      window.removeEventListener("scroll", onMove)
      cancelAnimationFrame(request)
    }
  }, [frames])

  return (
    <div className="relative bg-[#15181d] text-white" data-testid="year-story">
      <div
        ref={stage}
        className="sticky top-16 h-[calc(100svh-4rem)] overflow-hidden"
      >
        {/* The first picture stands in until the canvas has it */}
        <canvas
          ref={canvas}
          aria-hidden
          className="absolute inset-0 size-full bg-[url(/home/year/salinity-0.webp)] bg-cover bg-center"
        />
        <div
          aria-hidden
          className="absolute inset-0 bg-linear-to-t from-black/75 to-black/25 to-75% md:bg-linear-to-r md:from-black/65 md:to-transparent md:to-55%"
        />
        <div className="absolute top-4 right-5 left-5 flex items-center gap-4 sm:top-auto sm:right-8 sm:bottom-6 sm:left-auto sm:w-72">
          <p
            ref={date}
            className="w-32 shrink-0 font-chart text-lg tabular-nums"
          >
            January 3
          </p>
          <div
            aria-hidden
            className="h-1 flex-1 overflow-hidden rounded-full bg-white/25"
          >
            <div
              ref={bar}
              className="h-full origin-left bg-white"
              style={{ transform: "scaleX(0)" }}
            />
          </div>
        </div>
      </div>

      <div className="relative -mt-[calc(100svh-4rem)]">
        <div className="flex min-h-[calc(100svh-4rem)] flex-col justify-end px-5 pt-10 pb-20 sm:px-8 md:justify-center">
          <div className="mx-auto w-full max-w-7xl min-[1344px]:px-8">
            {opening}
          </div>
        </div>
        <div ref={chapters}>
          {YEAR_TEXT.map((chapter) => (
            <section
              key={chapter.id}
              aria-labelledby={`year-${chapter.id}`}
              className="flex min-h-[150svh] items-end px-5 pb-[24svh] sm:px-8 md:items-center md:pb-0"
            >
              <div className="mx-auto w-full max-w-7xl min-[1344px]:px-8">
                <div className="max-w-md rounded-lg bg-black/60 p-5 backdrop-blur-sm md:p-6">
                  <p className="flex items-center gap-2 text-sm text-white/75">
                    <chapter.icon aria-hidden className="size-4" />
                    {chapter.season}
                  </p>
                  <h2
                    id={`year-${chapter.id}`}
                    className="mt-2 font-chart text-3xl leading-tight"
                  >
                    {chapter.title}
                  </h2>
                  <p className="mt-3 leading-relaxed text-white/90">
                    {chapter.text}
                  </p>
                  <figure className="mt-4 text-xs text-white/75">
                    <div
                      aria-hidden
                      className="h-2 rounded-full"
                      style={{ background: ramps[chapter.id] }}
                    />
                    <figcaption className="mt-1.5 flex justify-between gap-2">
                      <span>{chapter.scale.low}</span>
                      <span>{chapter.scale.label}</span>
                      <span>{chapter.scale.high}</span>
                    </figcaption>
                  </figure>
                  <Link
                    href={chapter.href}
                    className="mt-4 inline-flex items-center gap-1.5 font-medium underline underline-offset-4"
                  >
                    {chapter.linkText}
                    <LuArrowRight aria-hidden className="size-4" />
                  </Link>
                </div>
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  )
}
