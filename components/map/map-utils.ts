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

/**
 * Great-circle distance between two [lat, lng] points, in miles (Haversine).
 */
export function getDistanceInMiles(
  pointA: [number, number],
  pointB: [number, number]
) {
  const [lat1, lon1] = pointA
  const [lat2, lon2] = pointB
  // Radius of the Earth in miles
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
