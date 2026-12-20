import { useEffect, useMemo, useState } from "react"

import {
  effectiveZoom,
  parsePlaces,
  Place,
  SELECTION_ZOOM_STEP,
  selectionZoom,
  selectLabels,
} from "./place-labels"
import { createSessionChoice } from "./session-choice"

export const PLACES_URL = "/data/places.json"
/** sessionStorage key of the reader's choice to hide the place names */
export const PLACE_NAMES_STORAGE_KEY = "map:place-names"

/** The reader's choice to see place names on the maps (the default) or not. */
export const usePlaceNamesChoice = createSessionChoice(PLACE_NAMES_STORAGE_KEY)

// Fetched once for all the maps of a visit
let request: Promise<Place[]> | null = null
const loadPlaces = () => {
  request ??= fetch(PLACES_URL)
    .then((response) => (response.ok ? response.json() : null))
    .then(parsePlaces)
    .catch(() => {
      // A map without names is still a map; ask again next time
      request = null
      return []
    })
  return request
}

const NONE: Place[] = []

/**
 * The places to label at a zoom, once the list has loaded. It is asked for
 * after the map's first render, so it never holds the map up.
 */
export function usePlaceLabels(enabled: boolean, zoom: number, pitch = 0) {
  const [places, setPlaces] = useState<Place[]>(NONE)
  useEffect(() => {
    if (!enabled) return
    let current = true
    loadPlaces().then((loaded) => {
      if (current) setPlaces(loaded)
    })
    return () => {
      current = false
    }
  }, [enabled])

  // Worked out again only when the zoom has moved a step (or the tilt has
  // changed the letter size): panning and turning leave the selection as
  // it is
  const step = selectionZoom(effectiveZoom(zoom, pitch))
  const selected = useMemo(
    () =>
      enabled ? selectLabels(places, step, step + SELECTION_ZOOM_STEP) : NONE,
    [enabled, places, step]
  )
  return useMemo(() => ({ places, selected }), [places, selected])
}
