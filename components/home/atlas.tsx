"use client"

import { useState } from "react"
import Link from "next/link"
import { MOVIES, MOVIES_ICON, TOOL_GROUPS } from "@/settings/home"
import type { IconType } from "react-icons"
import { LuArrowRight, LuPause, LuPlay } from "react-icons/lu"

import { cn } from "@/lib/utils"
import { useReducedMotion } from "@/app/interactive/ocean/_shared/useReducedMotion"

import { Clip } from "./clip"
import { movieMedia, toolMedia } from "./media"

interface Entry {
  href: string
  title: string
  detail: string
  icon: IconType
  media: ReturnType<typeof toolMedia> | ReturnType<typeof movieMedia>
  /** The movies are upright and drawn on white */
  isMovie: boolean
}

const GROUPS: { title: string; icon: IconType; entries: Entry[] }[] = [
  ...TOOL_GROUPS.map(({ title, icon, tools }) => ({
    title,
    icon,
    entries: tools.map((tool) => ({
      href: tool.href,
      title: tool.title,
      detail: tool.blurb,
      icon: tool.icon,
      media: toolMedia(tool.media, tool.still),
      isMovie: false,
    })),
  })),
  {
    title: "Forecast movies",
    icon: MOVIES_ICON,
    entries: MOVIES.map((movie) => ({
      href: movie.href,
      title: `${movie.region}: ${movie.title.toLowerCase()}`,
      detail: "The latest three-day forecast, hour by hour.",
      icon: movie.icon,
      media: movieMedia(movie.media),
      isMovie: true,
    })),
  },
]

/**
 * Everything on one page: a list of all the maps and movies, and beside it
 * one large screen that shows the one pointed at. On a phone, where nothing
 * can be pointed at, the screen lies above the list and shows the first.
 */
export function Atlas() {
  const [current, setCurrent] = useState(GROUPS[0].entries[0])
  const reducedMotion = useReducedMotion()
  /** What the reader last chose; until then the system's setting decides */
  const [choice, setChoice] = useState<boolean | null>(null)
  const isPlaying = choice ?? !reducedMotion

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)] lg:gap-12">
      <div className="lg:order-last">
        <figure className="lg:sticky lg:top-22">
          <div className="relative overflow-hidden rounded-lg border">
            <Clip
              // A new one for each entry: it starts from its first picture
              key={current.href}
              {...current.media}
              playing={isPlaying}
              eager
              sizes="(min-width: 1024px) 760px, 100vw"
              className={cn(
                "aspect-[8/5] lg:aspect-auto lg:h-[min(70vh,40rem)]",
                current.isMovie && "bg-white dark:brightness-[0.85]"
              )}
              imageClassName={current.isMovie ? "object-contain" : undefined}
            />
            <button
              type="button"
              onClick={() => setChoice(!isPlaying)}
              aria-label={isPlaying ? "Pause the preview" : "Play the preview"}
              className="map-surface absolute right-3 bottom-3 grid size-10 cursor-pointer place-items-center rounded-full border hover:bg-map-panel-hover"
            >
              {isPlaying ? (
                <LuPause className="size-4 fill-current" />
              ) : (
                <LuPlay className="size-4 translate-x-px fill-current" />
              )}
            </button>
          </div>
          <figcaption className="mt-3 flex items-start justify-between gap-4">
            <span>
              <span className="block font-chart text-xl">{current.title}</span>
              <span className="text-sm text-muted-foreground">
                {current.detail}
              </span>
            </span>
            <Link
              href={current.href}
              className="mt-1 inline-flex shrink-0 items-center gap-1.5 font-medium underline underline-offset-4"
            >
              Open
              <LuArrowRight aria-hidden className="size-4" />
            </Link>
          </figcaption>
        </figure>
      </div>

      <div className="space-y-7">
        {GROUPS.map(({ title, icon: Icon, entries }) => (
          <section key={title}>
            <h2 className="mb-1.5 flex items-center gap-2.5 font-chart text-xl">
              <Icon aria-hidden className="size-5 text-home-accent" />
              {title}
            </h2>
            <ul>
              {entries.map((entry) => (
                <li key={entry.href}>
                  <Link
                    href={entry.href}
                    // Not on touch: there a tap opens the page
                    onPointerEnter={(e) => {
                      if (e.pointerType !== "touch") setCurrent(entry)
                    }}
                    onFocus={() => setCurrent(entry)}
                    className={cn(
                      "-mx-3 flex items-center gap-3 rounded-md px-3 py-2",
                      entry === current && "bg-accent"
                    )}
                  >
                    <entry.icon
                      aria-hidden
                      className={cn(
                        "size-4 shrink-0 text-muted-foreground",
                        entry === current && "text-home-accent"
                      )}
                    />
                    <span className="font-medium sm:shrink-0">
                      {entry.title}
                    </span>
                    {!entry.isMovie && (
                      <span className="hidden truncate text-sm text-muted-foreground xl:inline">
                        {entry.detail}
                      </span>
                    )}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  )
}
