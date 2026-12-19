"use client"

import { useEffect, useMemo } from "react"
import L, { type LeafletMouseEvent } from "leaflet"
import { Marker, Rectangle, useMapEvents } from "react-leaflet"

import type { Box } from "@/lib/ocean/types"

export interface MapPin {
  id: number
  lat: number
  lng: number
  /** shown inside the marker, so identity never depends on colour alone */
  label: string
  color: string
}

const pinIcon = (label: string, color: string) =>
  L.divIcon({
    className: "",
    iconSize: [26, 26],
    iconAnchor: [13, 13],
    html: `<div style="width:26px;height:26px;border-radius:50%;background:${color};border:2px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.45),0 1px 3px rgba(0,0,0,.4);color:#fff;font:600 13px/22px system-ui,sans-serif;text-align:center;cursor:grab">${label}</div>`,
  })

function PinMarker({
  pin,
  onMove,
}: {
  pin: MapPin
  onMove: (id: number, lat: number, lng: number) => boolean
}) {
  // react-leaflet compares position by reference and calls setLatLng when it
  // changes; a new array on every render would yank the marker back mid-drag.
  const position = useMemo<[number, number]>(
    () => [pin.lat, pin.lng],
    [pin.lat, pin.lng]
  )
  const icon = useMemo(
    () => pinIcon(pin.label, pin.color),
    [pin.label, pin.color]
  )
  return (
    <Marker
      position={position}
      icon={icon}
      draggable
      keyboard={false}
      title={`Pin ${pin.label}: drag to move`}
      eventHandlers={{
        dragend: (e) => {
          const { lat, lng } = (e.target as L.Marker).getLatLng()
          // refused (e.g. dropped on land): put the marker back
          if (!onMove(pin.id, lat, lng)) {
            ;(e.target as L.Marker).setLatLng([pin.lat, pin.lng])
          }
        },
      }}
    />
  )
}

/** Numbered, draggable markers for the points being investigated. */
export function PinMarkers({
  pins,
  onMove,
}: {
  pins: MapPin[]
  onMove: (id: number, lat: number, lng: number) => boolean
}) {
  return (
    <>
      {pins.map((pin) => (
        <PinMarker key={pin.id} pin={pin} onMove={onMove} />
      ))}
    </>
  )
}

/** Dashed outline of a preset region's box. */
export function RegionOutline({ box, color }: { box: Box; color: string }) {
  return (
    <Rectangle
      bounds={[
        [box.south, box.west],
        [box.north, box.east],
      ]}
      interactive={false}
      pathOptions={{ color, weight: 2, dashArray: "6 5", fill: false }}
    />
  )
}

const overControl = (e: LeafletMouseEvent) =>
  (e.originalEvent?.target as Element | null)?.closest?.(".leaflet-control") !=
  null

/** Reports the visible area after every pan or zoom (and once at start). */
export function MapViewWatcher({
  onChange,
}: {
  onChange: (view: Box) => void
}) {
  const report = (map: L.Map) => {
    const b = map.getBounds()
    onChange({
      south: b.getSouth(),
      north: b.getNorth(),
      west: b.getWest(),
      east: b.getEast(),
    })
  }
  const map = useMapEvents({ moveend: () => report(map) })
  useEffect(() => report(map), []) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}

/**
 * Map hover and click, ignoring the pointer while it is over map controls
 * (the time slider, buttons) so using them doesn't change the readout or
 * drop pins.
 */
export function MapPointer({
  onHover,
  onClick,
}: {
  onHover: (latlng: L.LatLng | null) => void
  onClick: (latlng: L.LatLng) => void
}) {
  useMapEvents({
    mousemove: (e) => onHover(overControl(e) ? null : e.latlng),
    mouseout: () => onHover(null),
    click: (e) => {
      if (!overControl(e)) onClick(e.latlng)
    },
  })
  return null
}
