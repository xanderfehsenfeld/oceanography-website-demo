"use client"

import type { LatLng } from "leaflet"

import type { Box } from "@/lib/ocean/types"
import {
  MapPointer,
  MapViewWatcher,
  PinMarkers,
  RegionOutline,
  type MapPin,
} from "@/components/map/map-pins"

/** Pins, the selected region's outline and pointer handling, as one lazily loaded map layer. */
export default function MapLayers({
  pins,
  regionBox,
  regionColor,
  onMovePin,
  onHover,
  onClick,
  onViewChange,
}: {
  pins: MapPin[]
  regionBox: Box | null
  regionColor: string
  onMovePin: (id: number, lat: number, lng: number) => boolean
  onHover: (latlng: LatLng | null) => void
  onClick: (latlng: LatLng) => void
  onViewChange?: (view: Box) => void
}) {
  return (
    <>
      <MapPointer onHover={onHover} onClick={onClick} />
      {onViewChange && <MapViewWatcher onChange={onViewChange} />}
      {regionBox && <RegionOutline box={regionBox} color={regionColor} />}
      <PinMarkers pins={pins} onMove={onMovePin} />
    </>
  )
}
