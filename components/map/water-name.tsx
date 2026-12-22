"use client"

import { useEffect, useState } from "react"

import { formatLatLng } from "@/lib/ocean/grid"
import { loadRegions, regionAt, type RegionGrid } from "@/lib/places/regions"

/** The named waters, once they have loaded; null until then or without them */
export function useWaterRegions(): RegionGrid | null {
  const [grid, setGrid] = useState<RegionGrid | null>(null)
  useEffect(() => {
    let current = true
    loadRegions().then((loaded) => current && setGrid(loaded))
    return () => {
      current = false
    }
  }, [])
  return grid
}

/** The furthest a point may be from named water and take its name: ~2 km */
const FAR_CELLS = 20

/**
 * The name of the water at a point, with its basin of Puget Sound when that
 * is another name ("Dabob Bay, Hood Canal"). A point off the named water
 * (a pin, a cell at the shore, a channel the name's shape does not fill)
 * takes the nearest name within about 2 km. Null for
 * unnamed water, such as the open ocean.
 */
export function waterName(
  grid: RegionGrid | null,
  lat: number,
  lng: number,
  { withBasin = true } = {}
): string | null {
  if (!grid) return null
  const region =
    regionAt(grid, lng, lat, 0) ??
    regionAt(grid, lng, lat) ??
    // The named shapes do not always fill a channel to its shores
    regionAt(grid, lng, lat, FAR_CELLS)
  if (!region) return null
  return withBasin && region.basin && region.basin !== region.name
    ? `${region.name}, ${region.basin}`
    : region.name
}

/** A pin's name in a chart's legend: "Pin 1 · Dabob Bay", or "Pin 1" */
export function pinLabel(
  grid: RegionGrid | null,
  pin: { slot: number; lat: number; lng: number }
) {
  const name = waterName(grid, pin.lat, pin.lng, { withBasin: false })
  return name ? `Pin ${pin.slot + 1} · ${name}` : `Pin ${pin.slot + 1}`
}

/** The name of the water at a point, if it has one */
export function useWaterName(lat: number, lng: number) {
  return waterName(useWaterRegions(), lat, lng)
}

/**
 * A pinned point, short: the water's name, or its coordinates where the
 * water has none. The coordinates are always there to hover.
 */
export function PinPlace({ lat, lng }: { lat: number; lng: number }) {
  const name = useWaterName(lat, lng)
  const coordinates = formatLatLng(lat, lng)
  return name ? (
    <span title={coordinates}>{name}</span>
  ) : (
    <span className="tabular-nums">{coordinates}</span>
  )
}

/**
 * Where a point is, for a readout: the water's name, then its coordinates,
 * fainter. Coordinates alone where the water has no name.
 */
export function Where({ lat, lng }: { lat: number; lng: number }) {
  const name = useWaterName(lat, lng)
  return (
    <>
      {name && <span className="font-medium">{name} </span>}
      <span className="whitespace-nowrap tabular-nums opacity-75">
        {formatLatLng(lat, lng)}
      </span>
    </>
  )
}
