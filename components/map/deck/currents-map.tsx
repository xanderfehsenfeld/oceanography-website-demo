"use client"

import { ReactNode, useMemo, useState } from "react"
import type { PickingInfo } from "@deck.gl/core"
import { LineLayer } from "@deck.gl/layers"

import type { ColorScale } from "@/lib/ocean/colormap"
import { scalePosition } from "@/lib/ocean/colormap"
import { buildArrows, type CurrentsFrame } from "@/lib/ocean/currents"
import type { OceanGrid } from "@/lib/ocean/grid"
import type { Held } from "@/lib/ocean/held"
import type { Box } from "@/lib/ocean/types"

import DeckMap, { SEA_LEVEL_OVERLAY, toSiteZoom } from "./deck-map"
import { fieldLayer } from "./field-layer"
import { MapReadout, type MapCamera, type MapPosition } from "./field-map"
import type { LandPanel } from "./land/land-overlay"
import { ParticleLayer } from "./particle-layer"

export interface CurrentsBackdrop {
  /** speed at each cell, in the scale's units */
  values: Held<Float32Array> | null
  valuesNext?: Held<Float32Array> | null
  scale: ColorScale
}

export interface CurrentsMapProps {
  initialLat: number
  initialLong: number
  /** Initial zoom, in the site's (Leaflet) zoom scale */
  zoom: number
  grid: OceanGrid | undefined
  /**
   * East and north bytes side by side per cell; null while loading. Held,
   * like every large array passed as a prop (lib/ocean/held.ts).
   */
  frame: Held<Uint8Array> | null
  /** The next time step and how far towards it to draw (0..1), for playback */
  frameNext?: Held<Uint8Array> | null
  blend?: number
  /** speed of a velocity component at byte 0 or 254 */
  maxComponent: number
  /** colour by speed, for particles and arrows */
  scale: ColorScale
  /** speed as a coloured field under the particles */
  backdrop?: CurrentsBackdrop | null
  /**
   * Draw fixed arrows from this frame instead of moving particles (the
   * "reduce motion" setting)
   */
  arrows?: { frame: CurrentsFrame; table: Float32Array } | null
  /** fewer particles, for phones */
  sparse?: boolean
  onHover: (position: MapPosition | null) => void
  /** Called with the camera after every move (e.g. to keep it in the URL). */
  onCameraChange?: (camera: MapCamera) => void
  /** Colour bar etc.: the first land panel (see FieldMap) */
  legend?: ReactNode
  /** What is under the pointer, shown beside it (as on FieldMap) */
  readout?: (MapPosition & { content: ReactNode }) | null
  controls: ReactNode
  /** See DeckMap: min-h and max-h classes for the map */
  heightClassName?: string
  /** Legend, switches, charts: on the land when there is room (see DeckMap) */
  landPanels?: LandPanel[]
}

/** Distance between arrows, in pixels, at a whole-number zoom */
const ARROW_SPACING_PX = 26

const positionOf = (info: PickingInfo): MapPosition | null =>
  info.coordinate ? { lng: info.coordinate[0], lat: info.coordinate[1] } : null

/**
 * The deck.gl map with surface currents on it: particles that drift with
 * the flow, or fixed arrows, optionally over the speed as a coloured field.
 * It is all given to DeckMap as data, which clips it to the basemap's water.
 */
function CurrentsMap({
  initialLat,
  initialLong,
  zoom,
  grid,
  frame,
  frameNext,
  blend,
  maxComponent,
  scale,
  backdrop,
  arrows,
  sparse = false,
  onHover,
  onCameraChange,
  legend,
  readout,
  controls,
  heightClassName,
  landPanels,
}: CurrentsMapProps) {
  // Only the arrows need the view in React; the particle layer reads it on
  // the GPU side. Rounded, so a drag re-renders a few times, not per frame.
  const [view, setView] = useState<{ box: Box; level: number } | null>(null)

  const arrowData = useMemo(() => {
    if (!arrows || !grid || !view) return null
    // Arrows keep their place on the map; their spacing halves with each
    // whole zoom level so there are about as many on screen at any zoom
    const spacing = (ARROW_SPACING_PX * 360) / (512 * 2 ** view.level)
    const built = buildArrows(
      grid,
      arrows.frame,
      arrows.table,
      view.box,
      spacing,
      scale.domain[1]
    )
    const colors = new Uint8Array(built.length * 4)
    const lut = new Uint8Array(scale.lut.buffer, scale.lut.byteOffset, 1024)
    for (let i = 0; i < built.length; i++) {
      const k = Math.round(scalePosition(scale, built.speed[i]) * 255) * 4
      colors[i * 4] = lut[k]
      colors[i * 4 + 1] = lut[k + 1]
      colors[i * 4 + 2] = lut[k + 2]
      colors[i * 4 + 3] = 255
    }
    return {
      length: built.length,
      attributes: {
        getSourcePosition: { value: built.source, size: 2 },
        getTargetPosition: { value: built.target, size: 2 },
        getColor: { value: colors, size: 4 },
      },
    }
  }, [arrows, grid, view, scale])

  return (
    <DeckMap
      initialLat={initialLat}
      initialLong={initialLong}
      zoom={zoom}
      initialPitch={0}
      fullscreenScale={false}
      // the particles (or the field under them) are what the water shows
      bathymetry="off"
      // moving lines over lettering in the water's own tone hide it
      placeLabels={false}
      onHover={(info) => onHover(positionOf(info))}
      onPointerLeave={() => onHover(null)}
      onViewportChange={(viewport) => {
        onCameraChange?.({
          lat: viewport.latitude,
          lng: viewport.longitude,
          zoom: toSiteZoom(viewport.zoom),
        })
        if (!arrows) return
        const [west, south, east, north] = viewport.getBounds()
        // Whole lattice steps, with one to spare around the edge
        const level = Math.round(viewport.zoom)
        const step = (2 * ARROW_SPACING_PX * 360) / (512 * 2 ** level)
        const box = {
          west: Math.floor(west / step) * step,
          south: Math.floor(south / step) * step,
          east: Math.ceil(east / step) * step,
          north: Math.ceil(north / step) * step,
        }
        setView((prev) =>
          prev &&
          prev.level === level &&
          prev.box.west === box.west &&
          prev.box.south === box.south &&
          prev.box.east === box.east &&
          prev.box.north === box.north
            ? prev
            : { box, level }
        )
      }}
      layers={() => [
        // DeckMap draws these only where the basemap has water, so nothing
        // is painted over land and the coastline is the basemap's own
        grid &&
          backdrop &&
          fieldLayer({
            id: "currents-speed",
            grid,
            values: backdrop.values?.array ?? null,
            valuesNext: backdrop.valuesNext?.array ?? null,
            blend,
            scale: backdrop.scale,
            opacity: 0.8,
            parameters: SEA_LEVEL_OVERLAY,
          } as never),
        grid &&
          !arrows &&
          new ParticleLayer({
            id: "currents-particles",
            grid,
            frame: frame?.array ?? null,
            frameNext: frameNext?.array ?? null,
            blend,
            maxComponent,
            scale,
            areaPerParticle: sparse ? 130 : 90,
            maxParticles: sparse ? 20000 : 60000,
            // Tested against the terrain's depth, so in the 3D view hills
            // in front of the water hide it
            parameters: SEA_LEVEL_OVERLAY,
          } as never),
        arrowData &&
          new LineLayer({
            id: "currents-arrows",
            data: arrowData,
            getWidth: 1.6,
            widthUnits: "pixels",
            parameters: SEA_LEVEL_OVERLAY,
          } as never),
      ]}
      overlay={({ viewport }) =>
        readout && (
          <MapReadout viewport={viewport} at={readout}>
            {readout.content}
          </MapReadout>
        )
      }
      controls={controls}
      landPanels={[
        ...(legend
          ? [{ id: "legend", priority: 1, content: legend, narrow: 184 }]
          : []),
        ...(landPanels ?? []),
      ]}
      heightClassName={heightClassName}
    />
  )
}

export default CurrentsMap
