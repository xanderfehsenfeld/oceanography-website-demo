/**
 * LiveOcean's forecast movies, remade as interactive figures. Each entry is
 * one movie as LiveOcean makes it (github.com/parkermac/LO: the movie list
 * in post/daymovie0, daymovie2 and daymovie3; the domains, moorings and
 * wind scales in daymovie/dm_pfun.py; the panels in daymovie/plots.py).
 *
 * The movies' file names are kept as the ids: P1 is the plain movie (a map
 * over a sea-level panel) and Phab the one for the Harmful Algal Bloom
 * bulletin, with two close-ups beside the map.
 */

export interface MovieBounds {
  west: number
  south: number
  east: number
  north: number
}

/** A close-up of part of the map, outlined on it in its colour */
export interface MovieInset {
  id: string
  label: string
  bounds: MovieBounds
  /** CSS colour of the outline, on the map and around the close-up */
  color: string
  /** a point marked with a star, e.g. a mooring */
  star?: { lat: number; lon: number; label: string }
}

export type DrifterSetId = "PS" | "wgh0"

export interface MovieSpec {
  id: string
  title: string
  /** the forecast region the fields come from (forecast manifest) */
  region: "full" | "wgh"
  /** a forecast variable, or "speed": surface current speed from the drifters */
  variable: string
  level: "surface" | "bottom"
  /** the map's area; the whole region when absent */
  bounds?: MovieBounds
  /** the mooring (moorings.json) for the wind and the sea-level panel */
  mooring: string
  /** depths of the sea floor drawn as lines, m (whole region only) */
  isobaths?: number[]
  /** fixed colour range; otherwise fitted to the movie's area and days */
  range?: [number, number]
  /** model drifters drawn on the map */
  drifters?: DrifterSetId
  insets?: MovieInset[]
  /** days of the forecast's past included before its start (from earlier forecasts) */
  pastDays?: number
  /**
   * What differs from LiveOcean's movie, said under the figure: data the
   * movie uses that is not published
   */
  note?: string
}

const PUGET_SOUND: MovieBounds = {
  west: -123.6,
  south: 47,
  east: -122,
  north: 49,
}
const SOUTH_SOUND: MovieBounds = {
  west: -123.17,
  south: 47.03,
  east: -122.33,
  north: 47.55,
}
const WASHINGTON_SHELF: MovieBounds = {
  west: -126.1,
  south: 45.8,
  east: -123.7,
  north: 48.8,
}
const WILLAPA_GRAYS: MovieBounds = {
  west: -124.4,
  south: 46.35,
  east: -123.7,
  north: 47.1,
}

/** 0 to 10 mg/L, as in the movies, in the forecast's mmol/m³ (1 mmol O₂ is 32 mg) */
const OXYGEN_RANGE: [number, number] = [0, 10 / 0.032]

export const MOVIES: MovieSpec[] = [
  {
    id: "P1_PS_temp_top",
    title: "Puget Sound Surface Temperature",
    region: "full",
    variable: "temp",
    level: "surface",
    bounds: PUGET_SOUND,
    mooring: "pugetsound",
  },
  {
    id: "P1_PS_speed_top",
    title: "Puget Sound Surface Currents",
    region: "full",
    variable: "speed",
    level: "surface",
    bounds: PUGET_SOUND,
    mooring: "pugetsound",
    drifters: "PS",
    note: "LiveOcean does not publish its forecast currents, so the speed here is that of its forecast's drifters: 2,000 floats released across the Sound and carried by the surface currents for three days.",
  },
  {
    id: "P1_full_oxygen_bot",
    title: "Full Region Bottom Oxygen",
    region: "full",
    variable: "oxygen",
    level: "bottom",
    mooring: "westport",
    isobaths: [200],
    range: OXYGEN_RANGE,
  },
  {
    id: "P1_nshelf_oxygen_bot",
    title: "Washington Shelf Bottom Oxygen (5 days)",
    region: "full",
    variable: "oxygen",
    level: "bottom",
    bounds: WASHINGTON_SHELF,
    mooring: "willapa",
    isobaths: [100, 200],
    range: OXYGEN_RANGE,
    pastDays: 2,
  },
  {
    id: "Phab_full_salt_top",
    title: "Full Region Surface Salinity and Drifters",
    region: "full",
    variable: "salt",
    level: "surface",
    mooring: "westport",
    isobaths: [200],
    insets: [
      {
        id: "jdf",
        label: "Juan de Fuca Eddy",
        bounds: { west: -127, south: 47.2, east: -124, north: 49.8 },
        color: "#0fb5c4",
        star: { lat: 47.9692, lon: -124.9427, label: "ESP mooring" },
      },
      {
        id: "heceta",
        label: "Heceta Bank",
        // LiveOcean's close-up reaches 43.2°N; the site's maps stop at 44.2°N
        bounds: { west: -126.5, south: 44.2, east: -123.5, north: 45.8 },
        color: "#7b3f9e",
      },
    ],
    note: "The movie's Harmful Algal Bloom drifters are not published, so the close-ups show the surface salinity there instead. The site's maps stop at 44.2°N, so the Heceta Bank close-up shows only the north of LiveOcean's.",
  },
  {
    id: "P1_wgh_ARAG_top",
    title: "Willapa & Grays Surface Ocean Acidification",
    region: "wgh",
    variable: "ARAG",
    level: "surface",
    bounds: WILLAPA_GRAYS,
    mooring: "wgh",
  },
  {
    id: "P1_wgh_ARAG_bot",
    title: "Willapa & Grays Bottom Ocean Acidification",
    region: "wgh",
    variable: "ARAG",
    level: "bottom",
    bounds: WILLAPA_GRAYS,
    mooring: "wgh",
  },
  {
    id: "P1_wgh_temp_top",
    title: "Willapa & Grays Surface Temperature",
    region: "wgh",
    variable: "temp",
    level: "surface",
    bounds: WILLAPA_GRAYS,
    mooring: "wgh",
  },
  {
    id: "P1_wgh_salt_top",
    title: "Willapa & Grays Surface Salinity",
    region: "wgh",
    variable: "salt",
    level: "surface",
    bounds: WILLAPA_GRAYS,
    mooring: "wgh",
  },
  {
    id: "P1_wgh_speed_top",
    title: "Willapa & Grays Surface Currents",
    region: "wgh",
    variable: "speed",
    level: "surface",
    bounds: WILLAPA_GRAYS,
    mooring: "wgh",
    drifters: "wgh0",
    note: "LiveOcean does not publish its forecast currents, so the speed here is that of the forecast's drifters released in Willapa Bay.",
  },
  {
    id: "P1_Psouth_temp_top",
    title: "South Puget Sound Surface Temperature",
    region: "full",
    variable: "temp",
    level: "surface",
    bounds: SOUTH_SOUND,
    mooring: "southsound",
  },
  {
    id: "P1_Psouth_salt_top",
    title: "South Puget Sound Surface Salinity",
    region: "full",
    variable: "salt",
    level: "surface",
    bounds: SOUTH_SOUND,
    mooring: "southsound",
  },
]

export const movieById = (id: string) => MOVIES.find((m) => m.id === id)

/** The drifter files the movies use (LiveOcean's web bucket) */
export const DRIFTER_FILES: Record<
  DrifterSetId,
  { tracks: string; times: string }
> = {
  PS: { tracks: "PS_tracks.json", times: "PS_times.json" },
  wgh0: { tracks: "wgh0_tracks.json", times: "wgh0_times.json" },
}
