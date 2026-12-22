/**
 * How drifters and their paths look: every colour and width is here. Free of
 * deck.gl, so a page can draw the legend from the same numbers.
 *
 * The map is quiet greys and blues. A drifter is a small bright point (near
 * white on the dark map, deep teal on the light one) drawing a blue tail, so
 * that two thousand of them read as a moving swarm and not as a carpet of
 * discs. What the reader picked out is the one colour that is on neither:
 * coral on the light map, green on the dark one.
 */

export type RGB = [number, number, number]
export type RGBA = [number, number, number, number]

export const withAlpha = ([r, g, b]: RGB, alpha: number): RGBA => [
  r,
  g,
  b,
  Math.round(alpha * 255),
]

export const drifterColors = (isDark: boolean) =>
  isDark
    ? {
        /** The point where a drifter is now */
        head: [232, 244, 255] as RGB,
        /** Its tail and its track */
        drifter: [116, 174, 226] as RGB,
        active: [110, 232, 122] as RGB,
      }
    : {
        head: [10, 82, 110] as RGB,
        drifter: [34, 134, 166] as RGB,
        active: [232, 74, 40] as RGB,
      }

/**
 * Time since the start of a drift: violet, magenta, coral, amber. It gets
 * steadily lighter, so earlier and later also read without the hues. The same
 * on the light and the dark map, like the other scales (lib/ocean/colormap.ts).
 */
export const DRIFT_RAMP: RGB[] = [
  [92, 70, 214],
  [190, 52, 160],
  [244, 86, 80],
  [255, 178, 46],
]

export function driftColor(t: number): RGB {
  const at = Math.min(1, Math.max(0, t)) * (DRIFT_RAMP.length - 1)
  const i = Math.min(DRIFT_RAMP.length - 2, Math.floor(at))
  return DRIFT_RAMP[i].map((c, k) =>
    Math.round(c + (DRIFT_RAMP[i + 1][k] - c) * (at - i))
  ) as RGB
}

export const DRIFT_RAMP_CSS = `linear-gradient(to right, ${DRIFT_RAMP.map(
  (c) => `rgb(${c.join(" ")})`
).join(", ")})`

/** With more lines than this, dots at all their starts only hide them */
export const MAX_START_DOTS = 30

/** Up to this many lines are drawn at full strength */
const FEW_LINES = 6
/** From this many they are at their thinnest */
const MANY_LINES = 80

/**
 * A few lines are wide and solid, to be seen at a glance and followed one by
 * one. Many are thinner and let each other through, so that the routes most
 * drifters take stand out from the rest.
 */
export function lineStyle(count: number) {
  const t = Math.min(
    1,
    Math.max(
      0,
      Math.log(Math.max(count, 1) / FEW_LINES) /
        Math.log(MANY_LINES / FEW_LINES)
    )
  )
  return {
    width: 4 - 2.4 * t,
    alpha: 1 - 0.45 * t,
  }
}

// Small: the map's pointer finds a drifter a few pixels off (PICKING_RADIUS
// in deck-map.tsx), so they need not be large to be pointed at
const DRIFTER_RADIUS_M = 300
const DRIFTER_MIN_RADIUS_PX = 1.7
const DRIFTER_MAX_RADIUS_PX = 4

/** A drifter's radius on screen, px: it grows with the map, up to a point */
export const drifterRadiusPx = (metersPerPixel: number) =>
  Math.min(
    DRIFTER_MAX_RADIUS_PX,
    Math.max(DRIFTER_MIN_RADIUS_PX, DRIFTER_RADIUS_M / metersPerPixel)
  )

/**
 * The rim of a drifter's circle: a darker shade of its own colour, so that
 * circles that overlap can be told apart.
 */
export const rimColor = ([r, g, b, a]: RGBA): RGBA => [
  Math.round(r * 0.4),
  Math.round(g * 0.4),
  Math.round(b * 0.4),
  a,
]

/** Thinner on small circles, which would otherwise be all rim */
export const rimWidthPx = (radiusPx: number) =>
  Math.min(1.5, Math.max(0.6, radiusPx * 0.22))
