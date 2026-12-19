"use client"

import { ReactNode } from "react"
import { Viewport } from "@deck.gl/core"

export interface MapTextBoxPlacement {
  /** Top-left corner of the box, [lat, lng] */
  anchor: [number, number]
  /**
   * Zoom (site/Leaflet scale) at which the box is `width` x `height` screen
   * pixels when viewed straight down.
   */
  refZoom: number
  width: number
  height: number
}

// ─── Web Mercator in Leaflet's 256px-tile pixel space ────────────────────────

const worldSize = (zoom: number) => 256 * 2 ** zoom

function project(lat: number, lng: number, zoom: number): [number, number] {
  const size = worldSize(zoom)
  const sin = Math.sin((lat * Math.PI) / 180)
  return [
    size * (0.5 + lng / 360),
    size * (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)),
  ]
}

function unproject(x: number, y: number, zoom: number): [number, number] {
  const size = worldSize(zoom)
  const lng = (x / size) * 360 - 180
  const lat =
    (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / size))) * 180) / Math.PI
  return [lng, lat]
}

/** The box's four ground corners, [lng, lat]: TL, TR, BR, BL. */
export function textBoxCorners({
  anchor: [lat, lng],
  refZoom,
  width,
  height,
}: MapTextBoxPlacement): [number, number][] {
  const [x, y] = project(lat, lng, refZoom)
  return [
    unproject(x, y, refZoom),
    unproject(x + width, y, refZoom),
    unproject(x + width, y + height, refZoom),
    unproject(x, y + height, refZoom),
  ]
}

/**
 * CSS matrix3d mapping the rectangle (0,0)-(w,h) onto four screen points
 * (TL, TR, BR, BL): a 2D projective transform (Heckbert's square-to-quad).
 */
export function quadTransform(
  w: number,
  h: number,
  [[x0, y0], [x1, y1], [x2, y2], [x3, y3]]: [number, number][]
): string | null {
  const dx1 = x1 - x2
  const dx2 = x3 - x2
  const dx3 = x0 - x1 + x2 - x3
  const dy1 = y1 - y2
  const dy2 = y3 - y2
  const dy3 = y0 - y1 + y2 - y3

  let g = 0
  let k = 0
  if (Math.abs(dx3) > 1e-9 || Math.abs(dy3) > 1e-9) {
    const det = dx1 * dy2 - dx2 * dy1
    if (Math.abs(det) < 1e-12) return null
    g = (dx3 * dy2 - dx2 * dy3) / det
    k = (dx1 * dy3 - dx3 * dy1) / det
  }
  const a = x1 - x0 + g * x1
  const b = x3 - x0 + k * x3
  const d = y1 - y0 + g * y1
  const e = y3 - y0 + k * y3

  // Scale the unit square to w x h, then write as a column-major matrix3d
  const m = [
    a / w, d / w, 0, g / w,
    b / h, e / h, 0, k / h,
    0, 0, 1, 0,
    x0, y0, 0, 1,
  ] // prettier-ignore
  return m.every(Number.isFinite) ? `matrix3d(${m.join(",")})` : null
}

/**
 * A box of HTML pinned to an area of the map, lying flat on the ground: it
 * scales with zoom (twice as large per zoom level) and tilts with the map,
 * like a label printed on the chart. It ignores pointer events, so map
 * hover/pan/zoom work through it.
 *
 * Render it from DeckMap's `overlay` function, which provides the viewport.
 */
export default function MapTextBox({
  viewport,
  children,
  ...placement
}: MapTextBoxPlacement & { viewport: Viewport; children: ReactNode }) {
  const corners = textBoxCorners(placement)
  const screen = corners.map(
    ([lng, lat]) => viewport.project([lng, lat, 0]) as [number, number]
  )
  const transform = quadTransform(placement.width, placement.height, screen)
  if (!transform) return null

  return (
    <div
      className="pointer-events-none absolute top-0 left-0 z-10"
      style={{
        width: placement.width,
        height: placement.height,
        transformOrigin: "0 0",
        transform,
      }}
    >
      {children}
    </div>
  )
}
