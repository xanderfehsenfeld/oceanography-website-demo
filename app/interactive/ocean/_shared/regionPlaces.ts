import type { RegionDefinition } from "@/lib/ocean/types"
import type { MapRegion } from "@/components/map/deck/region-labels"

/**
 * The pipeline's regions (backend/oceanpipe/regions.py) as they are named on
 * the map, and where. Where there is no room for all of them the first are
 * kept. The narrow waters are named on the land beside them: a label on the
 * water would hide it.
 *
 * `outline` for those that are all the water in their box or polygon: the
 * open ocean and the shelf are only the part of theirs that is deep or
 * shallow enough, so the box would mislead.
 */
const REGION_PLACES: (Pick<
  MapRegion,
  "id" | "label" | "lat" | "lng" | "align"
> & {
  outline?: boolean
})[] = [
  { id: "offshore", label: "Open ocean", lat: 47.0, lng: -126.2 },
  {
    id: "pugetsound",
    label: "Puget Sound",
    lat: 47.55,
    lng: -122.17,
    align: "right",
    outline: true,
  },
  {
    id: "georgia",
    label: "Strait of Georgia",
    lat: 49.12,
    lng: -124.44,
    outline: true,
  },
  {
    id: "juandefuca",
    label: "Strait of Juan de Fuca",
    lat: 47.93,
    lng: -123.6,
    outline: true,
  },
  { id: "shelf", label: "Shelf", lat: 47.2, lng: -124.72 },
  {
    id: "hoodcanal",
    label: "Hood Canal",
    lat: 47.5,
    lng: -123.6,
    outline: true,
  },
  {
    id: "columbia",
    label: "Columbia plume",
    lat: 46.3,
    lng: -124.3,
    outline: true,
  },
  // The Willapa Bay & Grays Harbor model (the forecast's nested grid)
  {
    id: "grays",
    label: "Grays Harbor",
    lat: 46.98,
    lng: -123.72,
    align: "right",
    outline: true,
  },
  {
    id: "willapa",
    label: "Willapa Bay",
    lat: 46.55,
    lng: -123.72,
    align: "right",
    outline: true,
  },
  { id: "coast", label: "Coastal ocean", lat: 46.72, lng: -124.3 },
]

/** The regions to name on the map: those that `valueOf` has a value for. */
export const placeRegions = (
  regions: RegionDefinition[] | undefined,
  valueOf: (id: string) => Pick<MapRegion, "value" | "note"> | null
): MapRegion[] =>
  REGION_PLACES.flatMap(({ outline, ...place }) => {
    const region = regions?.find((r) => r.id === place.id)
    const value = region && valueOf(place.id)
    if (!value) return []
    return {
      ...place,
      ...value,
      box: outline ? region.box : null,
      polygon: outline ? region.polygon : undefined,
    }
  })
