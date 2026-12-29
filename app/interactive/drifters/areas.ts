import type { MapCamera } from "@/components/map/deck/deck-map"
import type { MapBounds } from "@/components/map/map-scale"

import type { IDataFileNames } from "./types"

/** Where drifters are simulated: a forecast's files and where to look */
export interface DrifterArea {
  id: "pugetsound" | "willapa" | "custom"
  label: string
  /** For the switch on the map, which is narrow */
  short: string
  files: IDataFileNames
  /** Where the map opens */
  camera: MapCamera
  /** What the map flies to when the area is picked */
  bounds: MapBounds
  /** Playback runs this many times faster */
  speedMultiplier?: number
  /** Draw every drifter's whole track from the start */
  showAllLines?: boolean
}

export const DRIFTER_AREAS: DrifterArea[] = [
  {
    id: "pugetsound",
    label: "Puget Sound and the straits",
    short: "Puget Sound",
    files: { tracks: "PS_tracks.json", times: "PS_times.json" },
    camera: { lat: 47.8, lng: -122.75, zoom: 9.2 },
    bounds: { west: -123.3, east: -122.2, south: 47.2, north: 48.4 },
    speedMultiplier: 4,
  },
  {
    id: "willapa",
    label: "Willapa Bay and Grays Harbor",
    short: "Willapa & Grays",
    files: { tracks: "wgh0_tracks.json", times: "wgh0_times.json" },
    camera: { lat: 46.6, lng: -124.15, zoom: 9.8 },
    bounds: { west: -124.4, east: -123.8, south: 46.35, north: 47.05 },
    showAllLines: true,
  },
  {
    id: "custom",
    label: "Willapa Bay, six release sites (2025)",
    short: "Willapa 2025",
    files: { tracks: "willapa25_tracks.json", times: "willapa25_times.json" },
    camera: { lat: 46.5, lng: -124.15, zoom: 10 },
    bounds: { west: -124.35, east: -123.8, south: 46.35, north: 46.75 },
    showAllLines: true,
  },
]

export type DrifterAreaId = DrifterArea["id"]

export const areaById = (id: string) =>
  DRIFTER_AREAS.find((area) => area.id === id) ?? DRIFTER_AREAS[0]

/** All the drifters playing, or the paths from one spot */
export const DRIFTER_VIEWS = ["all", "spot"] as const
export type DrifterView = (typeof DRIFTER_VIEWS)[number]
