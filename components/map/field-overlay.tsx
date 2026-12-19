"use client"

import { useEffect, useRef, useState } from "react"
import L from "leaflet"
import { useMap } from "react-leaflet"

import { paintRaster, type ColorScale } from "@/lib/ocean/colormap"
import type { OceanGrid, Raster } from "@/lib/ocean/grid"

/**
 * L.ImageOverlay that shows a canvas instead of an <img>. Leaflet's
 * SVGOverlay does the same thing for an <svg>; reusing ImageOverlay keeps
 * its positioning and zoom animation.
 */
const CanvasOverlay = L.ImageOverlay.extend({
  _initImage(this: {
    _url: unknown
    _image: HTMLElement
    _zoomAnimated: boolean
    options: L.ImageOverlayOptions
  }) {
    const el = (this._image = this._url as HTMLCanvasElement)
    L.DomUtil.addClass(el, "leaflet-image-layer")
    if (this._zoomAnimated) L.DomUtil.addClass(el, "leaflet-zoom-animated")
    if (this.options.className) L.DomUtil.addClass(el, this.options.className)
    el.onselectstart = () => false
    el.onmousemove = () => false
  },
}) as unknown as new (
  canvas: HTMLCanvasElement,
  bounds: L.LatLngBoundsExpression,
  options?: L.ImageOverlayOptions
) => L.ImageOverlay

/** Zoom level from which cells are drawn as crisp squares instead of blended. */
const PIXELATED_FROM_ZOOM = 11

/**
 * Draws a gridded field (one value per grid cell, NaN = no data) on the map.
 * The canvas is evenly spaced in Web Mercator (see buildRaster), so Leaflet
 * can stretch it over the grid's bounds.
 */
export default function FieldOverlay({
  grid,
  raster,
  values,
  scale,
  opacity = 0.9,
}: {
  grid: OceanGrid
  raster: Raster
  values: Float32Array | null
  scale: ColorScale
  opacity?: number
}) {
  const map = useMap()
  const [canvas] = useState(() => document.createElement("canvas"))
  const imageRef = useRef<ImageData | null>(null)
  const overlayRef = useRef<L.ImageOverlay | null>(null)

  useEffect(() => {
    canvas.width = raster.width
    canvas.height = raster.height
    imageRef.current = null
    const { south, west, north, east } = raster.bounds
    const overlay = new CanvasOverlay(
      canvas,
      [
        [south, west],
        [north, east],
      ],
      { interactive: false, opacity }
    ).addTo(map)
    overlayRef.current = overlay

    const updateSmoothing = () => {
      canvas.style.imageRendering =
        map.getZoom() >= PIXELATED_FROM_ZOOM ? "pixelated" : "auto"
    }
    updateSmoothing()
    map.on("zoomend", updateSmoothing)
    return () => {
      map.off("zoomend", updateSmoothing)
      overlay.remove()
      overlayRef.current = null
    }
    // opacity has its own effect below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map, canvas, raster])

  useEffect(() => {
    overlayRef.current?.setOpacity(opacity)
  }, [opacity])

  useEffect(() => {
    const ctx = canvas.getContext("2d")
    if (!ctx) return
    if (!values) {
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      return
    }
    const image =
      imageRef.current ?? ctx.createImageData(raster.width, raster.height)
    imageRef.current = image
    paintRaster(values, grid, raster, scale, new Uint32Array(image.data.buffer))
    ctx.putImageData(image, 0, 0)
  }, [canvas, grid, raster, values, scale])

  return null
}
