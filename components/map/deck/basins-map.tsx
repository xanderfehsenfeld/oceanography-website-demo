"use client"

import { useEffect, useState } from "react"
import type { PickingInfo } from "@deck.gl/core"
import { PolygonLayer } from "@deck.gl/layers"

import { loadRegions, regionAt, type RegionGrid } from "@/lib/places/regions"
import { cn } from "@/lib/utils"

import {
  BASIN_AREAS,
  basinAreaAt,
  basinAreaOf,
  type BasinArea,
} from "../basins"
import type { MapBounds } from "../map-scale"
import DeckMap from "./deck-map"

/** All of Puget Sound, from Olympia to Deception Pass */
const BOUNDS: MapBounds = {
  west: -123.22,
  south: 47.0,
  east: -122.14,
  north: 48.49,
}
/** The regions are in cells of about 100 m; one of grace at the shore */
const NEAR_CELLS = 1

const FILL_ALPHA = 60
const ON_TOP = { depthCompare: "always", depthWriteEnabled: false } as const

/** What is pointed at: the area and, on water, the named water in it */
export interface BasinHover {
  areaId: string
  water: string | null
}

/**
 * Puget Sound's basins and straits, each outlined in its colour. A figure:
 * the view is fixed. The area `activeId` stands out from the others.
 */
export default function BasinsMap({
  activeId,
  onHover,
}: {
  activeId: string | null
  onHover: (hover: BasinHover | null) => void
}) {
  const [grid, setGrid] = useState<RegionGrid | null>(null)
  useEffect(() => {
    let current = true
    loadRegions().then((loaded) => current && setGrid(loaded))
    return () => {
      current = false
    }
  }, [])

  const point = ({ coordinate }: PickingInfo) => {
    if (!coordinate) return onHover(null)
    const [lng, lat] = coordinate
    const region = grid && regionAt(grid, lng, lat, NEAR_CELLS)
    const ownArea = basinAreaOf(region)
    // On land, and between two outlines, what the lines say or the water does
    const area = ownArea ?? basinAreaAt(lng, lat)
    onHover(area && { areaId: area.id, water: ownArea ? region!.name : null })
  }

  return (
    <DeckMap
      initialLat={(BOUNDS.south + BOUNDS.north) / 2}
      initialLong={(BOUNDS.west + BOUNDS.east) / 2}
      zoom={8.5}
      initialPitch={0}
      fixedBounds={BOUNDS}
      bathymetry="off"
      placeLabels={false}
      heightClassName="h-[42rem] max-h-[42rem]"
      onHover={point}
      onClick={point}
      onPointerLeave={() => onHover(null)}
      // They cross land, so not among the data, which is cut at the shore
      overlayLayers={({ isDark }) => {
        const colorOf = (area: BasinArea) => (isDark ? area.dark : area.light)
        return [
          new PolygonLayer<BasinArea>({
            id: "basin-outlines",
            data: BASIN_AREAS,
            getPolygon: (area) => area.outline,
            getFillColor: (area) => [
              ...colorOf(area),
              area.id === activeId ? FILL_ALPHA : 0,
            ],
            getLineColor: (area) => [
              ...colorOf(area),
              !activeId || area.id === activeId ? 255 : 110,
            ],
            getLineWidth: (area) => (area.id === activeId ? 5 : 3),
            lineWidthUnits: "pixels",
            lineJointRounded: true,
            parameters: ON_TOP,
            updateTriggers: {
              getFillColor: [activeId, isDark],
              getLineColor: [activeId, isDark],
              getLineWidth: activeId,
            },
          }),
        ]
      }}
      overlay={({ viewport }) =>
        BASIN_AREAS.map(({ id, name, lat, lng }) => {
          const [x, y] = viewport.project([lng, lat])
          return (
            <span
              key={id}
              // The list under the map says the same to a screen reader
              aria-hidden
              className={cn(
                "map-surface pointer-events-none absolute top-0 left-0 z-[5] rounded border px-1.5 py-0.5 text-[11px] leading-tight font-medium whitespace-nowrap transition-opacity",
                activeId && activeId !== id && "opacity-40"
              )}
              style={{
                transform: `translate(${x}px, ${y}px) translate(-50%, -50%)`,
              }}
            >
              {name}
            </span>
          )
        })
      }
    />
  )
}
