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
