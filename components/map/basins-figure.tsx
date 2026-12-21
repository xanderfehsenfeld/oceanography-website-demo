"use client"

import { useState } from "react"
import dynamic from "next/dynamic"

import { cn } from "@/lib/utils"
import { Skeleton } from "@/components/ui/skeleton"

import { BASIN_AREAS, type RGB } from "./basins"
import type { BasinHover } from "./deck/basins-map"

// deck.gl needs WebGL, so the map only renders in the browser
const BasinsMap = dynamic(() => import("./deck/basins-map"), {
  ssr: false,
  loading: () => <Skeleton className="h-[42rem]" />,
})

const css = (color: RGB) => `rgb(${color.join(" ")})`

/**
 * The basins and straits of Puget Sound on a map, for articles. Pointing at
 * the map, or at a name in the list, picks out that area.
 */
export default function BasinsFigure() {
  const [hover, setHover] = useState<BasinHover | null>(null)
  const [listed, setListed] = useState<string | null>(null)
  const activeId = listed ?? hover?.areaId ?? null
  const active = BASIN_AREAS.find((area) => area.id === activeId)
  const water = !listed && hover?.water !== active?.name ? hover?.water : null

  return (
    <figure
      // Beside the text where there is room, as a picture would be
      className="not-prose mb-4 lg:float-left lg:mr-6 lg:w-[26rem]"
      aria-label="Map of the basins and straits of Puget Sound"
    >
      <BasinsMap activeId={activeId} onHover={setHover} />
      <figcaption className="mt-3 text-sm md:mt-11 md:pl-5">
        {/* A line of its own whatever is pointed at: nothing moves */}
        <p className="min-h-5" data-testid="basins-pointed-at">
          {active ? (
            <>
              <strong>{active.name}</strong>
              {water ? `: ${water}` : ` (${active.kind})`}
            </>
          ) : (
            "Point at the map to see what an area is called."
          )}
        </p>
        <ul className="mt-2 grid grid-cols-2 gap-x-3 gap-y-0.5">
          {BASIN_AREAS.map((area) => (
            <li key={area.id}>
              <button
                type="button"
                className={cn(
                  "flex w-full items-center gap-2 rounded px-1 py-1 text-left hover:bg-muted focus-visible:bg-muted",
                  activeId === area.id && "bg-muted"
                )}
                onPointerEnter={() => setListed(area.id)}
                onPointerLeave={() => setListed(null)}
                onFocus={() => setListed(area.id)}
                onBlur={() => setListed(null)}
              >
                <span
                  aria-hidden
                  className="size-3 shrink-0 rounded-sm bg-(--light) dark:bg-(--dark)"
                  style={
                    {
                      "--light": css(area.light),
                      "--dark": css(area.dark),
                    } as React.CSSProperties
                  }
                />
                {area.name}
              </button>
            </li>
          ))}
        </ul>
      </figcaption>
    </figure>
  )
}
