import type { ReactNode } from "react"
import type { Viewport } from "@deck.gl/core"

import type { WindAt } from "@/lib/ocean/wind"

/** The circle on the explorers' maps, which have more else on them, px */
const EXPLORER_RADIUS = 36

/** The wind at a mooring, for a map that draws it with a `WindMark` */
export interface MapWind {
  mooring: { lat: number; lon: number; knots: number }
  wind: WindAt | null
}

/** The mark on an explorer's map: nothing without wind to show. */
export const ExplorerWindMark = ({
  viewport,
  at,
}: {
  viewport: Viewport
  at?: MapWind | null
}) =>
  at?.wind ? (
    <WindMark viewport={viewport} {...at} maxRadius={EXPLORER_RADIUS} />
  ) : null

/**
 * The way the wind blows on the screen, as a unit vector (y down). Through
 * the map's own projection, as a map can be turned and tilted.
 */
export function windOnScreen(
  viewport: Pick<Viewport, "project">,
  at: { lat: number; lon: number },
  { u, v }: { u: number; v: number }
): [number, number] {
  // About a kilometre downwind
  const step = 0.01 / Math.hypot(u, v)
  const east = (u * step) / Math.cos((at.lat * Math.PI) / 180)
  const [x0, y0] = viewport.project([at.lon, at.lat])
  const [x1, y1] = viewport.project([at.lon + east, at.lat + v * step])
  const length = Math.hypot(x1 - x0, y1 - y0) || 1
  return [(x1 - x0) / length, (y1 - y0) / length]
}

/**
 * The movies' wind: a circle round the mooring whose radius stands for
 * `knots`, and an arrow from the mooring the way the wind blows, as long as
 * its speed on that scale.
 */
export default function WindMark({
  viewport,
  mooring,
  wind,
  maxRadius = 64,
}: {
  viewport: Viewport
  mooring: { lat: number; lon: number; knots: number }
  wind?: WindAt | null
  /** the circle's radius at most, px */
  maxRadius?: number
}) {
  const [x, y] = viewport.project([mooring.lon, mooring.lat])
  const radius = Math.round(
    Math.max(
      26,
      Math.min(maxRadius, Math.min(viewport.width, viewport.height) * 0.12)
    )
  )
  const pad = 8
  const size = 2 * (radius + pad)
  const c = radius + pad
  let arrow: ReactNode = null
  if (wind && wind.knots > 0.05) {
    const length = (wind.knots / mooring.knots) * radius
    const [ux, uy] = windOnScreen(viewport, mooring, wind)
    const head = Math.min(9, Math.max(5, length * 0.35))
    const tx = c + ux * length
    const ty = c + uy * length
    const bx = tx - ux * head
    const by = ty - uy * head
    arrow = (
      <>
        <line
          x1={c}
          y1={c}
          x2={bx}
          y2={by}
          strokeWidth={2.5}
          className="stroke-current"
        />
        <polygon
          points={`${tx},${ty} ${bx - uy * head * 0.55},${by + ux * head * 0.55} ${bx + uy * head * 0.55},${by - ux * head * 0.55}`}
          className="fill-current"
        />
      </>
    )
  }
  return (
    <>
      <svg
        aria-hidden
        width={size}
        height={size}
        className="pointer-events-none absolute top-0 left-0 z-[5] overflow-visible text-neutral-900 dark:text-neutral-100"
        style={{ transform: `translate(${x - c}px, ${y - c}px)` }}
      >
        <circle
          cx={c}
          cy={c}
          r={radius}
          fill="none"
          strokeWidth={1.25}
          className="stroke-current opacity-60"
        />
        {arrow}
        <circle cx={c} cy={c} r={3.5} className="fill-current" />
      </svg>
      <span
        aria-hidden
        className="pointer-events-none absolute top-0 left-0 z-[5] rounded bg-white/45 px-1 text-center text-[10px] leading-tight text-neutral-900 italic dark:bg-black/35 dark:text-neutral-100"
        style={{
          transform: `translate(${x + radius * 0.72}px, ${y + radius * 0.72}px)`,
        }}
      >
        {mooring.knots} knot
        <br />
        wind
      </span>
    </>
  )
}
