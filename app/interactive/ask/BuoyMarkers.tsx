"use client"

import { useEffect, useEffectEvent, useRef } from "react"

import type { UnitSystem } from "@/lib/units"
import { cn } from "@/lib/utils"
import { useUnitSystem } from "@/components/settings/unit-system"
import {
  formatValue,
  variableById,
} from "@/app/interactive/ocean/forecast/variables"

import type { Buoy } from "./buoys"
import { Tag } from "./MapTag"
import { useShownScene } from "./SceneContext"

const clock = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
})
/** Half as wide as what a buoy measures, px */
const TAG_HALF = 122
/** Nearer to the top of the map than this there is no room for it above */
const ROOM_ABOVE = 80
/** On a phone the legend is there */
const ROOM_UNDER_LEGEND = 200
const NARROW = 640

/** "Temperature 9.8 °C, LiveOcean 9.6 °C" */
export const readingsOf = ({ values }: Buoy, system: UnitSystem) =>
  values.map(({ variable, measured, model }) => {
    const v = variableById(variable)
    return `${v.label} ${formatValue(v, measured, system)}, LiveOcean ${formatValue(v, model, system)}`
  })

/**
 * The buoys the reader has looked at in an answer: small dots, so that they
 * hide little, and what one measures only while it is pointed at or open.
 */
export default function BuoyMarkers({
  project,
  width,
  onEnter,
  onHidden,
}: {
  /** Where a place is on the map, px */
  project: (place: { lng: number; lat: number }) => number[]
  /** The map's, px */
  width: number
  /** The pointer has come from the map onto one */
  onEnter: () => void
  /** One was opened that is out of view, or under a panel */
  onHidden: (buoy: Buoy) => void
}) {
  const { buoys, pointBuoy, toggleBuoy } = useShownScene()
  const { seen, pointed, open } = buoys
  const system = useUnitSystem()
  const opened = useRef<HTMLButtonElement>(null)
  const look = useEffectEvent(() => {
    if (!open || !opened.current) return
    const { x, y, width, height } = opened.current.getBoundingClientRect()
    const top = document.elementFromPoint(x + width / 2, y + height / 2)
    if (!top?.closest("[data-buoy]")) onHidden(open)
  })
  useEffect(() => look(), [open])

  // One at a time says what it measures
  const told = pointed ?? open
  const shown =
    pointed && !seen.some(({ name }) => name === pointed.name)
      ? [...seen, pointed]
      : seen
  return shown.map((buoy) => {
    const [x, y] = project(buoy)
    const isTold = told?.name === buoy.name
    return (
      <div key={buoy.name} className="contents">
        <button
          ref={open?.name === buoy.name ? opened : undefined}
          type="button"
          data-buoy
          aria-label={`${buoy.name}: ${readingsOf(buoy, system).join("; ")}`}
          aria-pressed={open?.name === buoy.name}
          // Larger to a finger than it looks
          className="group absolute top-0 left-0 z-10 flex size-7 cursor-pointer items-center justify-center rounded-full focus-visible:ring-2 focus-visible:ring-map-panel-ring focus-visible:outline-none"
          style={{
            transform: `translate(${x}px, ${y}px) translate(-50%, -50%)`,
          }}
          onPointerEnter={({ pointerType }) => {
            if (pointerType !== "mouse") return
            onEnter()
            pointBuoy(buoy)
          }}
          onPointerLeave={() => pointBuoy(null)}
          onPointerMove={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation()
            toggleBuoy(buoy)
          }}
        >
          <span
            className={cn(
              "rounded-full border-slate-900 bg-yellow-400 shadow-[0_0_0_1.5px_white] transition-[width,height] motion-reduce:transition-none",
              isTold ? "size-4 border-[3px]" : "size-2.5 border-2"
            )}
          />
        </button>
        {isTold && (
          // All of it on the map
          <Tag
            x={Math.max(TAG_HALF, Math.min(width - TAG_HALF, x))}
            y={y}
            isBelow={y < (width < NARROW ? ROOM_UNDER_LEGEND : ROOM_ABOVE)}
          >
            {buoy.name}
            {readingsOf(buoy, system).map((reading) => (
              <span key={reading} className="block font-normal tabular-nums">
                {reading}
              </span>
            ))}
            <span className="block font-normal opacity-80">
              Measured {clock.format(new Date(buoy.at))}
            </span>
          </Tag>
        )}
      </div>
    )
  })
}
