"use client"

import { useEffect, useRef } from "react"

import "leaflet-pixi-overlay" // Must be called before the 'leaflet' import

import L, { LeafletMouseEvent, PixiOverlayUtils } from "leaflet"
import { useTheme } from "next-themes"
import { Container, Graphics, Ticker } from "pixi.js"
import { useMap } from "react-leaflet"

import { IPoints } from "@/app/interactive/fetchData"
import {
  buildTrailIndex,
  pathEndFrame,
  queryDriftersAt,
  TrailIndex,
} from "@/app/interactive/drifters/_pathways/trailIndex"

// @refresh reset

/** Hover search radius, in screen pixels (constant regardless of zoom) */
const SEARCH_RADIUS_PX = 16
/** Cap on simultaneous trails, nearest first, to keep drawing smooth */
const MAX_TRAILS = 200
/** Forecast frames revealed per second of animation */
const FRAMES_PER_SECOND = 150
/** Cursor must move this far (screen px) before trails restart */
const MOVE_THRESHOLD_PX = 4
/** Start a new Graphics chunk every N ticks so only recent geometry is rebuilt */
const TICKS_PER_CHUNK = 8
/** Trail line width, in screen pixels */
const LINE_WIDTH_PX = 2
/**
 * Path opacity. Overlapping paths blend, so routes many drifters share build
 * up to a stronger colour than ones taken by a single drifter.
 */
const LINE_ALPHA = 0.35
/** Leading dot radius, in screen pixels */
const HEAD_RADIUS_PX = 1.75

const METERS_PER_MILE = 1609.344

export interface PathwaysSelection {
  /** Number of drifters near the cursor at the start time (after the MAX_TRAILS cap) */
  count: number
  /** Search radius around the cursor, in miles */
  radiusMiles: number
  /** How far the animation has progressed from the start time, in frames */
  elapsedFrames: number
  /** True once every path has reached its full drift duration */
  isComplete: boolean
}

interface ActiveTrail {
  id: number
  /** Last frame already drawn into the chunk graphics */
  drawnUpTo: number
}

const colorsFor = (isDark: boolean) => ({
  line: isDark ? "lime" : "darkgreen",
  head: isDark ? "lightskyblue" : "blue",
})

/**
 * Hover-driven drifter pathways. Hovering the map finds the drifters that are
 * near the cursor at `startFrame`, then animates their paths forward for
 * `durationFrames`. Moving the cursor, or changing the start time or duration,
 * clears the paths and starts again.
 *
 * Pointer input comes from Leaflet map events rather than PIXI hit testing, so
 * the overlay never captures events and pan/zoom work normally.
 */
const PathwaysOverlay = ({
  points,
  startFrame,
  durationFrames,
  onLoadData,
  onSelectionChange,
}: {
  points: IPoints[]
  /** Frame at which drifters are matched to the cursor position */
  startFrame: number
  /** How many frames forward from the start to draw each path */
  durationFrames: number
  onLoadData?: () => void
  onSelectionChange?: (selection: PathwaysSelection | null) => void
}) => {
  const leafletMap = useMap()
  const { theme } = useTheme()

  // Latest values for imperative callbacks, without re-running the setup effect
  const isDarkRef = useRef(theme === "dark")
  const startFrameRef = useRef(startFrame)
  const durationFramesRef = useRef(durationFrames)
  const onLoadDataRef = useRef(onLoadData)
  const onSelectionChangeRef = useRef(onSelectionChange)
  onLoadDataRef.current = onLoadData
  onSelectionChangeRef.current = onSelectionChange

  // Set by the setup effect
  const redrawAllRef = useRef<() => void>(() => undefined)
  const restartRef = useRef<() => void>(() => undefined)

  useEffect(() => {
    isDarkRef.current = theme === "dark"
    redrawAllRef.current()
  }, [theme])

  useEffect(() => {
    startFrameRef.current = startFrame
    durationFramesRef.current = durationFrames
    restartRef.current()
  }, [startFrame, durationFrames])

  useEffect(() => {
    if (!points.length) return

    const index: TrailIndex = buildTrailIndex(points)
    const { xs, ys, frameCount } = index

    const pixiContainer = new Container()
    pixiContainer.eventMode = "none"

    const trailsContainer = new Container()
    const heads = new Graphics()
    pixiContainer.addChild(trailsContainer, heads)

    let utils: PixiOverlayUtils | null = null
    let ticker: Ticker | null = null
    let dirty = false

    let currentChunk: Graphics | null = null
    let ticksInChunk = 0

    let trails: ActiveTrail[] = []
    let progress = 0
    let isComplete = true
    /** Cursor position (layer units) the current paths were selected at */
    let origin: { x: number; y: number } | null = null
    let radiusMiles = 0

    let pendingEvent: LeafletMouseEvent | null = null
    let isInteracting = false
    let lastReport = 0

    const scale = () => utils?.getScale() || 1
    const lineWidth = () => LINE_WIDTH_PX / scale()
    const endFrame = () =>
      pathEndFrame(index, startFrameRef.current, durationFramesRef.current)

    const newChunk = () => {
      currentChunk = new Graphics()
      currentChunk.lineStyle({
        width: lineWidth(),
        color: colorsFor(isDarkRef.current).line,
        alpha: LINE_ALPHA,
      })
      trailsContainer.addChild(currentChunk)
      ticksInChunk = 0
      return currentChunk
    }

    const clearTrailGraphics = () => {
      for (const child of trailsContainer.removeChildren()) {
        child.destroy()
      }
      currentChunk = null
      heads.clear()
    }

    const drawHeads = () => {
      heads.clear()
      heads.beginFill(colorsFor(isDarkRef.current).head, 0.9)
      const r = HEAD_RADIUS_PX / scale()
      for (const t of trails) {
        const i = t.id * frameCount + t.drawnUpTo
        heads.drawCircle(xs[i], ys[i], r)
      }
      heads.endFill()
    }

    /** Append each path's newly revealed frames to the given chunk */
    const extendTrails = (chunk: Graphics, upToProgress: number) => {
      const end = Math.min(startFrameRef.current + upToProgress, endFrame())
      for (const t of trails) {
        if (end > t.drawnUpTo) {
          const base = t.id * frameCount
          chunk.moveTo(xs[base + t.drawnUpTo], ys[base + t.drawnUpTo])
          for (let f = t.drawnUpTo + 1; f <= end; f++) {
            chunk.lineTo(xs[base + f], ys[base + f])
          }
          t.drawnUpTo = end
        }
      }
      return end >= endFrame()
    }

    const report = (force = false) => {
      const now = performance.now()
      if (!force && now - lastReport < 100) return
      lastReport = now
      onSelectionChangeRef.current?.(
        origin
          ? {
              count: trails.length,
              radiusMiles,
              elapsedFrames:
                Math.min(startFrameRef.current + Math.floor(progress), endFrame()) -
                startFrameRef.current,
              isComplete,
            }
          : null
      )
    }

    /** Rebuild everything at the current progress (zoom/theme change) */
    const redrawAll = () => {
      if (!utils) return
      clearTrailGraphics()
      for (const t of trails) t.drawnUpTo = startFrameRef.current
      extendTrails(newChunk(), Math.floor(progress))
      drawHeads()
      dirty = true
    }
    redrawAllRef.current = redrawAll

    /** Select drifters at the current origin and start time, and animate from zero */
    const selectAtOrigin = () => {
      if (!origin) return
      const radius = SEARCH_RADIUS_PX / scale()
      trails = queryDriftersAt(
        index,
        startFrameRef.current,
        origin.x,
        origin.y,
        radius,
        MAX_TRAILS
      ).map(({ id }) => ({ id, drawnUpTo: startFrameRef.current }))
      progress = 0
      isComplete = trails.length === 0 || endFrame() <= startFrameRef.current

      clearTrailGraphics()
      newChunk()
      drawHeads()
      dirty = true
      report(true)
    }

    // Start time or duration changed: re-run the current selection
    restartRef.current = () => {
      if (utils && origin) selectAtOrigin()
    }

    const clearSelection = () => {
      trails = []
      origin = null
      progress = 0
      isComplete = true
      clearTrailGraphics()
      dirty = true
      report(true)
    }

    const startAt = (e: LeafletMouseEvent) => {
      if (!utils) return
      const p = utils.latLngToLayerPoint(e.latlng)

      if (origin) {
        const moved = Math.hypot(p.x - origin.x, p.y - origin.y) * scale()
        if (moved < MOVE_THRESHOLD_PX) return
      }

      const edge = leafletMap.containerPointToLatLng(
        e.containerPoint.add([SEARCH_RADIUS_PX, 0])
      )
      radiusMiles = leafletMap.distance(e.latlng, edge) / METERS_PER_MILE
      origin = { x: p.x, y: p.y }
      selectAtOrigin()
    }

    const tick = () => {
      if (pendingEvent) {
        startAt(pendingEvent)
        pendingEvent = null
      }

      if (!isComplete && utils) {
        progress += (FRAMES_PER_SECOND * (ticker?.elapsedMS ?? 16)) / 1000
        if (!currentChunk || ticksInChunk >= TICKS_PER_CHUNK) newChunk()
        ticksInChunk++
        isComplete = extendTrails(currentChunk!, Math.floor(progress))
        drawHeads()
        dirty = true
        report(isComplete)
      }

      if (dirty && utils) {
        utils.getRenderer().render(pixiContainer)
        dirty = false
      }
    }

    let prevZoom: number | null = null
    const drawCallback = (u: PixiOverlayUtils) => {
      const firstDraw = !utils
      utils = u

      if (firstDraw) {
        ticker = new Ticker()
        ticker.maxFPS = 60
        ticker.add(tick)
        ticker.start()
        onLoadDataRef.current?.()
      }

      const zoom = u.getMap().getZoom()
      if (prevZoom !== null && prevZoom !== zoom) redrawAll()
      prevZoom = zoom

      u.getRenderer().render(pixiContainer)
    }

    const overlay = L.pixiOverlay(drawCallback, pixiContainer, {})
    overlay.addTo(leafletMap)

    const isOverControl = (e: LeafletMouseEvent) =>
      (e.originalEvent?.target as Element | null)?.closest?.(".leaflet-control")

    const onMouseMove = (e: LeafletMouseEvent) => {
      if (isInteracting || isOverControl(e)) return
      pendingEvent = e
    }
    // Tap support for touch devices, where there is no hover
    const onClick = (e: LeafletMouseEvent) => {
      if (isOverControl(e)) return
      pendingEvent = e
    }
    const onMouseOut = () => {
      pendingEvent = null
      clearSelection()
    }
    const onInteractionStart = () => {
      isInteracting = true
      pendingEvent = null
    }
    const onInteractionEnd = () => {
      isInteracting = false
    }

    leafletMap.on("mousemove", onMouseMove)
    leafletMap.on("click", onClick)
    leafletMap.on("mouseout", onMouseOut)
    leafletMap.on("dragstart zoomstart", onInteractionStart)
    leafletMap.on("dragend zoomend", onInteractionEnd)

    return () => {
      leafletMap.off("mousemove", onMouseMove)
      leafletMap.off("click", onClick)
      leafletMap.off("mouseout", onMouseOut)
      leafletMap.off("dragstart zoomstart", onInteractionStart)
      leafletMap.off("dragend zoomend", onInteractionEnd)

      redrawAllRef.current = () => undefined
      restartRef.current = () => undefined
      ticker?.stop()
      ticker?.destroy()
      overlay.removeFrom(leafletMap)
      overlay.remove()
      pixiContainer.destroy({ children: true })
    }
  }, [points, leafletMap])

  return null
}

export default PathwaysOverlay
