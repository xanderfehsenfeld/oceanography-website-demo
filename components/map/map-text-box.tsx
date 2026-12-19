"use client"

import { ReactNode, useEffect, useState } from "react"
import L from "leaflet"
import { createPortal } from "react-dom"
import { useMap } from "react-leaflet"

const SVG_NS = "http://www.w3.org/2000/svg"

export interface MapTextBoxPlacement {
  /** Top-left corner of the box, [lat, lng] */
  anchor: [number, number]
  /** Zoom level at which the box is `width` x `height` screen pixels */
  refZoom: number
  width: number
  height: number
}

/**
 * A box of HTML content pinned to a geographic area of the map. It scales with
 * the map (twice as large per zoom level), like a label printed on the chart,
 * and follows Leaflet's zoom animation.
 *
 * Implemented as an SVG overlay with a <foreignObject>: Leaflet stretches the
 * SVG to the box's geographic bounds, and the viewBox scales the HTML inside.
 * It ignores pointer events, so map hover/pan/zoom work through it.
 */
export default function MapTextBox({
  anchor: [lat, lng],
  refZoom,
  width,
  height,
  children,
}: MapTextBoxPlacement & { children: ReactNode }) {
  const map = useMap()

  // Created once; this component only renders client-side (dynamic, ssr: false)
  const [{ svg, foreignObject }] = useState(() => {
    const svg = document.createElementNS(SVG_NS, "svg")
    svg.style.pointerEvents = "none"
    svg.style.overflow = "visible"
    const foreignObject = document.createElementNS(SVG_NS, "foreignObject")
    svg.appendChild(foreignObject)
    return { svg, foreignObject }
  })

  useEffect(() => {
    svg.setAttribute("viewBox", `0 0 ${width} ${height}`)
    foreignObject.setAttribute("x", "0")
    foreignObject.setAttribute("y", "0")
    foreignObject.setAttribute("width", String(width))
    foreignObject.setAttribute("height", String(height))

    // Exact pixel size at refZoom, so the box keeps its aspect ratio
    const topLeft = map.project([lat, lng], refZoom)
    const bottomRight = topLeft.add([width, height])
    const bounds = L.latLngBounds(
      map.unproject(topLeft, refZoom),
      map.unproject(bottomRight, refZoom)
    )

    const layer = L.svgOverlay(svg, bounds, { interactive: false }).addTo(map)
    return () => {
      layer.remove()
    }
  }, [map, svg, foreignObject, lat, lng, refZoom, width, height])

  return createPortal(children, foreignObject)
}
