import { mercatorY } from "@/lib/ocean/grid"

import type { MovieBounds } from "./movies"

/**
 * Where a movie's charts are: beside the map, in a row below it (the map
 * has its close-ups beside it), or everything in one column (phones).
 */
export type MovieLayout = "beside" | "charts-below" | "stacked"

/** A window's title, padding and the map's longitude scale, px */
const WINDOW_FRAME = 68
const GAP = 12

/**
 * What each layout leaves of the window's height for things other than the
 * map, px, and the least and most the map gets: the page's header and title
 * above, the charts where they are below the map, the caption and the first
 * of the text. On short windows and phones, where the least applies, that
 * takes scrolling past the title.
 */
const FIT: Record<MovieLayout, { rest: number; min: number; max: number }> = {
  beside: { rest: 490, min: 300, max: 600 },
  "charts-below": { rest: 440, min: 280, max: 480 },
  stacked: { rest: 820, min: 260, max: 480 },
}

/** The tallest a movie's main map may be in a window this tall, px */
export function mapHeight(viewportHeight: number, layout: MovieLayout) {
  const { rest, min, max } = FIT[layout]
  return Math.min(max, Math.max(min, viewportHeight - rest))
}

/** Two close-ups, one above the other, end level with a map this tall */
export function closeUpHeight(mainHeight: number) {
  return Math.floor((mainHeight - WINDOW_FRAME - GAP) / 2)
}

/** Width over height of an area on the (Mercator) map */
export function aspectOf({ west, south, east, north }: MovieBounds) {
  const dx = ((east - west) * Math.PI) / 180
  return dx / (mercatorY(north) - mercatorY(south))
}

const latitudeOf = (y: number) =>
  ((2 * Math.atan(Math.exp(y)) - Math.PI / 2) * 180) / Math.PI

/** A map's window is made as wide as this much zooming in can fill, times */
export const FILL_ZOOM = 1.6
/** The most a map opens zoomed in, where its window is wider still, times */
const MAX_ZOOM = 2

/**
 * The part of `bounds` a map opens on in a frame of this shape (width over
 * height): all of its width, and only as much of its height as fills the
 * frame, around the latitude `around` and with all of the areas `keep`.
 * Without this a tall area in a wide frame is a strip between empty margins.
 */
export function openingBounds(
  bounds: MovieBounds,
  frameAspect: number,
  around?: number,
  keep: MovieBounds[] = []
): MovieBounds {
  const south = mercatorY(bounds.south)
  const north = mercatorY(bounds.north)
  const whole = north - south
  const kept = keep.map((k) => [
    Math.max(south, mercatorY(k.south)),
    Math.min(north, mercatorY(k.north)),
  ])
  const keepSouth = Math.min(...kept.map(([s]) => s))
  const keepNorth = Math.max(...kept.map(([, n]) => n))
  const height = Math.min(
    whole,
    Math.max(
      whole / MAX_ZOOM,
      whole * (aspectOf(bounds) / Math.max(frameAspect, 0.01)),
      kept.length ? keepNorth - keepSouth : 0
    )
  )
  const middle = around === undefined ? (south + north) / 2 : mercatorY(around)
  let from = middle - height / 2
  if (kept.length)
    from = Math.min(keepSouth, Math.max(keepNorth - height, from))
  from = Math.min(north - height, Math.max(south, from))
  return {
    ...bounds,
    south: latitudeOf(from),
    north: latitudeOf(from + height),
  }
}
