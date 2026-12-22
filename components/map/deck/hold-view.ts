import { WebMercatorViewport } from "@deck.gl/core"

interface FlatView {
  longitude: number
  latitude: number
  zoom: number
}

/** How much further in than the whole area a held map zooms (8 times) */
const ZOOM_IN = 3
/** ...but no closer than this (deck.gl's scale): the model's cells show */
const CLOSEST = 12

/** The zooms of a map held to the area that `home` shows. */
export const heldZooms = (home: FlatView) => ({
  minZoom: home.zoom,
  maxZoom: Math.max(home.zoom, Math.min(home.zoom + ZOOM_IN, CLOSEST)),
})

/**
 * `view` moved west, if need be, until its right edge is no further than
 * `east`: a wide map runs out of basemap there, and only there (to the west
 * is sea, drawn as far as it goes).
 */
export function keepWestOf<V extends FlatView>(
  view: V,
  width: number,
  east: number
): V {
  const half = ((width / 2) * 360) / (512 * 2 ** view.zoom)
  return { ...view, longitude: Math.min(view.longitude, east - half) }
}

/** Far less than a pixel, in the units of `projectFlat` (0..512) */
const TINY = 1e-9

/**
 * `view` moved the least that keeps it within what `home` shows, on a map of
 * the same size. A view that is already within comes back with the very same
 * numbers: deck.gl stops an animation whose steps are changed.
 */
export function holdView(
  view: FlatView,
  home: FlatView,
  size: { width: number; height: number }
): FlatView {
  const { minZoom, maxZoom } = heldZooms(home)
  const zoom = Math.min(maxZoom, Math.max(minZoom, view.zoom))
  const flat = new WebMercatorViewport({ ...size, ...home })
  const [homeX, homeY] = flat.projectFlat([home.longitude, home.latitude])
  const [x, y] = flat.projectFlat([view.longitude, view.latitude])
  // How far the centre can go before an edge passes the home view's edge
  const room = (length: number) =>
    (length / 2) * (2 ** -home.zoom - 2 ** -zoom) + TINY
  const hold = (at: number, middle: number, reach: number) =>
    Math.min(middle + reach, Math.max(middle - reach, at))
  const heldX = hold(x, homeX, room(size.width))
  const heldY = hold(y, homeY, room(size.height))
  const [longitude, latitude] = flat.unprojectFlat([heldX, heldY])
  return {
    zoom,
    longitude: heldX === x ? view.longitude : longitude,
    latitude: heldY === y ? view.latitude : latitude,
  }
}
