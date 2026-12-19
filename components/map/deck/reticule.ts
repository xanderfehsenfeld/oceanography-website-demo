import { Viewport } from "@deck.gl/core"
import { LineLayer, ScatterplotLayer, TextLayer } from "@deck.gl/layers"

import { getDistanceInMiles } from "../map-utils"

/** On-screen radius of the selection reticule, in pixels (same as before). */
export const RETICULE_SCREEN_RADIUS_PX = 100

const METERS_PER_MILE = 1609.344

export interface ReticuleState {
  longitude: number
  latitude: number
  radiusMeters: number
}

// ─── formatting (unchanged from the PIXI reticule) ───────────────────────────

export function fmtLat(v: number): string {
  return `${Math.abs(v).toFixed(2)}° ${v >= 0 ? "N" : "S"}`
}

export function fmtLng(v: number): string {
  return `${Math.abs(v).toFixed(2)}° ${v >= 0 ? "E" : "W"}`
}

export function fmtDistance(miles: number): string {
  if (miles < 0.1) return `${Math.round(miles * 5280)} ft radius`
  return `${miles.toFixed(1)} mi radius`
}

// ─── geometry ────────────────────────────────────────────────────────────────

/**
 * Place the reticule at a screen point. Its ground radius is whatever
 * RETICULE_SCREEN_RADIUS_PX pixels measures at that point, so it shrinks and
 * grows with zoom like the old one, and stays correct when the map is tilted.
 */
export function reticuleAt(
  viewport: Viewport,
  x: number,
  y: number
): ReticuleState | null {
  const centre = viewport.unproject([x, y])
  const edge = viewport.unproject([x + RETICULE_SCREEN_RADIUS_PX, y])
  if (!centre || !edge || centre.some((v) => !Number.isFinite(v))) return null
  const miles = getDistanceInMiles(
    [centre[1], centre[0]],
    [edge[1], edge[0]]
  )
  return {
    longitude: centre[0],
    latitude: centre[1],
    radiusMeters: miles * METERS_PER_MILE,
  }
}

/** Offset a lng/lat by metres east/north. */
function offsetMeters(
  [lng, lat]: [number, number],
  east: number,
  north: number
): [number, number] {
  const dLat = north / 111320
  const dLng = east / (111320 * Math.cos((lat * Math.PI) / 180))
  return [lng + dLng, lat + dLat]
}

/** Indices of the points (flat [lng, lat, ...]) inside the reticule. */
export function pointsInReticule(
  reticule: ReticuleState,
  positions: Float32Array
): number[] {
  const radiusMiles = reticule.radiusMeters / METERS_PER_MILE
  const inside: number[] = []
  for (let i = 0; i < positions.length / 2; i++) {
    const d = getDistanceInMiles(
      [reticule.latitude, reticule.longitude],
      [positions[i * 2 + 1], positions[i * 2]]
    )
    if (d <= radiusMiles) inside.push(i)
  }
  return inside
}

// ─── layers ──────────────────────────────────────────────────────────────────

// Always draw the reticule on top: it's UI, not terrain-anchored data.
const ON_TOP = { depthCompare: "always", depthWriteEnabled: false } as const

export function reticuleLayers(
  reticule: ReticuleState | null,
  isDark: boolean
) {
  if (!reticule) return []

  const centre: [number, number] = [reticule.longitude, reticule.latitude]
  const r = reticule.radiusMeters
  const extend = r * 1.05
  const lineColor: [number, number, number, number] = isDark
    ? [0xaa, 0xaa, 0xaa, 204]
    : [0x66, 0x66, 0x66, 204]
  const textColor: [number, number, number, number] = isDark
    ? [0xcc, 0xcc, 0xcc, 255]
    : [0x55, 0x55, 0x55, 255]
  const miles = r / METERS_PER_MILE

  const labels = [
    {
      // latitude, on the left arm, above the line
      position: offsetMeters(centre, -extend * 0.7, 0),
      text: fmtLat(reticule.latitude),
      angle: 0,
      anchor: "middle" as const,
      baseline: "bottom" as const,
      offset: [0, -4] as [number, number],
    },
    {
      // longitude, on the bottom arm, reading bottom-to-top
      position: offsetMeters(centre, 0, -extend * 0.7),
      text: fmtLng(reticule.longitude),
      angle: 90,
      anchor: "middle" as const,
      baseline: "bottom" as const,
      offset: [-4, 0] as [number, number],
    },
    {
      // distance scale, just outside the circle on the right
      position: offsetMeters(centre, r, 0),
      text: fmtDistance(miles),
      angle: 0,
      anchor: "start" as const,
      baseline: "center" as const,
      offset: [6, 0] as [number, number],
    },
  ]

  return [
    new ScatterplotLayer({
      id: "reticule-circle",
      data: [centre],
      getPosition: (d: [number, number]) => d,
      getRadius: r,
      radiusUnits: "meters",
      filled: true,
      getFillColor: isDark ? [169, 169, 169, 128] : [211, 211, 211, 128],
      stroked: true,
      getLineColor: [128, 0, 128, 200],
      lineWidthUnits: "pixels",
      getLineWidth: 1,
      parameters: ON_TOP,
      updateTriggers: { getRadius: r },
    }),
    new LineLayer({
      id: "reticule-crosshair",
      data: [
        [offsetMeters(centre, -extend, 0), offsetMeters(centre, extend, 0)],
        [offsetMeters(centre, 0, -extend), offsetMeters(centre, 0, extend)],
      ],
      getSourcePosition: (d: [number, number][]) => d[0],
      getTargetPosition: (d: [number, number][]) => d[1],
      getColor: lineColor,
      getWidth: 1,
      parameters: ON_TOP,
    }),
    new TextLayer({
      id: "reticule-labels",
      data: labels,
      getPosition: (d) => d.position,
      getText: (d) => d.text,
      getAngle: (d) => d.angle,
      getTextAnchor: (d) => d.anchor,
      getAlignmentBaseline: (d) => d.baseline,
      getPixelOffset: (d) => d.offset,
      getColor: textColor,
      getSize: 11,
      fontFamily: "Arial, Helvetica, sans-serif",
      parameters: ON_TOP,
    }),
  ]
}
