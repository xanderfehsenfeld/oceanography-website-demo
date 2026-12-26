import { ticks } from "d3"

/** Reticule radius as a fraction of the map's shorter side */
export const RETICULE_SIZE_FRACTION = 0.2
/** Never smaller than this, so it stays usable on small screens */
export const RETICULE_MIN_RADIUS_PX = 50

/**
 * On-screen reticule radius in pixels for a map of the given size: a fixed
 * fraction of the map's shorter side, so the selection area stays in
 * proportion to the view (e.g. larger in fullscreen).
 */
export function reticuleRadiusPx(mapWidth: number, mapHeight: number): number {
  return Math.max(
    RETICULE_MIN_RADIUS_PX,
    Math.min(mapWidth, mapHeight) * RETICULE_SIZE_FRACTION
  )
}

/**
 * Pathways selection radius as a fraction of the map's shorter side. This is
 * the one number to tune: it is both the ring drawn at the pointer and the
 * area drifters are picked from.
 */
export const PATHWAYS_RADIUS_FRACTION = 0.075
/** Small enough for a narrow channel, large enough to hit with a finger */
export const PATHWAYS_MIN_RADIUS_PX = 28
/** So a fullscreen map does not select half a basin */
export const PATHWAYS_MAX_RADIUS_PX = 48

/**
 * On-screen radius in pixels of the pathways pages' reticule: about 36 px on
 * a desktop map (roughly 480 px wide), growing a little with the map.
 */
export function pathwaysRadiusPx(mapWidth: number, mapHeight: number): number {
  return Math.min(
    PATHWAYS_MAX_RADIUS_PX,
    Math.max(
      PATHWAYS_MIN_RADIUS_PX,
      Math.min(mapWidth, mapHeight) * PATHWAYS_RADIUS_FRACTION
    )
  )
}

/** A fullscreen scale shorter than this is hidden rather than drawn */
export const SCALE_MIN_LENGTH_PX = 120
/** Under this length a scale gets about two ticks instead of four */
export const SCALE_FEW_TICKS_BELOW_PX = 240

const mercatorY = (lat: number) =>
  Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))
const inverseMercatorY = (y: number) =>
  (Math.atan(Math.exp(y)) * 360) / Math.PI - 90

export interface ScaleTick {
  /** Longitude or latitude at the tick, in degrees */
  value: number
  /** Distance from the start of the scale, in pixels */
  offset: number
}

/**
 * Ticks for a scale drawn inside the map along part of one edge.
 *
 * `min` and `max` are the longitudes (or latitudes) at pixel 0 and pixel
 * `totalPx` of that edge; the scale covers only the pixels between
 * `insetStart` and `totalPx - insetEnd`, so it can stop short of the
 * controls at each end. Latitude is not linear in screen pixels (Web
 * Mercator), so the vertical scale is placed through the projection.
 *
 * Returns null when the free length is too short to be useful.
 */
export function insetScaleTicks({
  min,
  max,
  totalPx,
  insetStart,
  insetEnd,
  isHorizontal,
}: {
  min: number
  max: number
  totalPx: number
  insetStart: number
  insetEnd: number
  isHorizontal: boolean
}): { length: number; ticks: ScaleTick[]; tickCount: number } | null {
  const length = totalPx - insetStart - insetEnd
  if (!(length >= SCALE_MIN_LENGTH_PX) || min === max) return null

  const toFlat = isHorizontal ? (v: number) => v : mercatorY
  const fromFlat = isHorizontal ? (v: number) => v : inverseMercatorY
  const flatMin = toFlat(min)
  const flatMax = toFlat(max)
  const valueAt = (px: number) =>
    fromFlat(flatMin + ((flatMax - flatMin) * px) / totalPx)
  const pixelAt = (value: number) =>
    ((toFlat(value) - flatMin) / (flatMax - flatMin)) * totalPx

  const start = valueAt(insetStart)
  const end = valueAt(totalPx - insetEnd)
  const tickCount = length < SCALE_FEW_TICKS_BELOW_PX ? 2 : 4
  return {
    length,
    tickCount,
    ticks: ticks(Math.min(start, end), Math.max(start, end), tickCount).map(
      (value) => ({ value, offset: pixelAt(value) - insetStart })
    ),
  }
}

/**
 * Great-circle distance between two [lat, lng] points, in miles (Haversine).
 */
export function getDistanceInMiles(
  pointA: [number, number],
  pointB: [number, number]
) {
  const [lat1, lon1] = pointA
  const [lat2, lon2] = pointB
  // Mean radius of the Earth in miles (6371 km)
  const R = 3958.8

  const toRad = (value: number) => (value * Math.PI) / 180

  const dLat = toRad(lat2 - lat1)
  const dLon = toRad(lon2 - lon1)

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2)

  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}
