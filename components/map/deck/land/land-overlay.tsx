"use client"

import {
  ReactNode,
  RefObject,
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react"
import { MapViewState, WebMercatorViewport } from "@deck.gl/core"
import { createPortal } from "react-dom"

import { cn } from "@/lib/utils"

import { beyondTiles, holdsData, waterFeaturesIn } from "../water-mask"
import { InLandPanelCard } from "./in-card"
import {
  buildGrid,
  CELL_PX,
  gridSize,
  mercatorMapping,
  pictureSize,
  rasterizeWater,
  sampleWater,
  type Rect,
  type WaterShape,
} from "./occupancy"
import {
  placePanels,
  type LandGrid,
  type PanelRequest,
  type Spot,
} from "./place"

/**
 * Something a page shows on the land of its map, where it covers no data:
 * a legend, a few switches, a chart. The map finds the land (see
 * `LandOverlay`); when there is none in view the panel is at its `home`.
 */
export interface LandPanel {
  id: string
  content: ReactNode
  /**
   * Where the panel is when it is not on the land. `"map"` (the default):
   * a card at the top of the map, like a legend. An element: somewhere on
   * the page, usually under the map, where the content is drawn as it is,
   * without a card. Null while the page has not made that element yet.
   */
  home?: "map" | HTMLElement | null
  /**
   * For a panel whose home is on the page: its size on the land, px. The
   * height is a first guess, corrected once the panel has been drawn there.
   */
  size?: { width: number; height: number }
  /**
   * A smaller width, px, that the panel can also be drawn at. Tried when
   * there is no land for it as it is, which is usual on a small map. The
   * content has to fit itself to the card.
   */
  narrow?: number
}

/** How long the camera must be still before panels are placed, ms */
const REST_MS = 180
/** Where panels at home on the map start: right of the map's buttons, px */
const HOME_LEFT_PX = 68
const HOME_TOP_PX = 10
const HOME_GAP_PX = 8

interface Size {
  width: number
  height: number
}

/** A panel's measured size is kept for each width it can be drawn at */
const sizeKey = (id: string, width: 0 | 1) => `${id}|${width}`

/** How far a panel is shrunk when it fits nowhere at its own size */
const SHRUNK = 0.85

/**
 * The ways a panel can be drawn, in the order they are tried: as it is, at
 * its narrow width, and then each of those shrunk.
 */
interface Variant {
  /** 0: its own width, 1: its narrow width */
  width: 0 | 1
  scale: number
}
const variantsOf = (hasNarrow: boolean): Variant[] =>
  hasNarrow
    ? [
        { width: 0, scale: 1 },
        { width: 1, scale: 1 },
        { width: 0, scale: SHRUNK },
        { width: 1, scale: SHRUNK },
      ]
    : [
        { width: 0, scale: 1 },
        { width: 0, scale: SHRUNK },
      ]

interface Layout {
  /** The view the spots were found for */
  view: string
  /** The map's size then: on a map of another size the panels start afresh */
  size: string
  spots: Map<string, Spot | null>
  /** Kept only for the debug view (`?landdebug` in the address) */
  grid?: LandGrid
}

const NO_SPOTS = new Map<string, Spot | null>()

/**
 * Draws a map's land panels, each on the land when a free place for it is
 * in view and at its home otherwise.
 *
 * Placing happens when the camera has come to rest, not while it moves:
 * until then the panels stay where they were, faded and out of the
 * pointer's way, and then glide to their new places. A panel keeps its
 * place for as long as that place is still land (place.ts).
 *
 * The land is found the same way for a tilted or turned map as for one
 * seen from straight above (occupancy.ts).
 *
 * `active` false sends every panel home: for a map too small to spare the
 * room, or a reader who has switched the panels off.
 */
export default function LandOverlay({
  panels,
  viewState,
  size,
  active,
  container,
}: {
  panels: LandPanel[]
  viewState: MapViewState
  /** The map's size, px */
  size: Size
  active: boolean
  /** The map's element: its `[data-land-avoid]` children are kept clear */
  container: RefObject<HTMLElement | null>
}) {
  // Sizes of the panels as drawn in the map, by id
  const [measured, setMeasured] = useState<ReadonlyMap<string, Size>>(new Map())
  const observer = useRef<ResizeObserver | null>(null)
  const elements = useRef(new Map<string, HTMLElement>())

  useEffect(() => {
    const ro = new ResizeObserver((entries) => {
      setMeasured((before) => {
        let after: Map<string, Size> | null = null
        for (const entry of entries) {
          const { landPanel, landSize } = (entry.target as HTMLElement).dataset
          if (!landPanel) continue
          const id = sizeKey(landPanel, landSize === "1" ? 1 : 0)
          const { offsetWidth: width, offsetHeight: height } =
            entry.target as HTMLElement
          const was = before.get(id)
          if (was?.width === width && was.height === height) continue
          after ??= new Map(before)
          after.set(id, { width, height })
        }
        return after ?? before
      })
    })
    observer.current = ro
    for (const element of elements.current.values()) ro.observe(element)
    return () => ro.disconnect()
  }, [])

  const track = useCallback((id: string, element: HTMLElement | null) => {
    const was = elements.current.get(id)
    if (was === element) return
    if (was) observer.current?.unobserve(was)
    if (element) {
      elements.current.set(id, element)
      observer.current?.observe(element)
    } else elements.current.delete(id)
  }, [])

  const [layout, setLayout] = useState<Layout | null>(null)
  const [debug] = useState(
    () =>
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).has("landdebug")
  )
  const spots = active && layout ? layout.spots : NO_SPOTS

  // What to find room for: each panel at every size it can be drawn at.
  // A size it has been drawn at is known; one it has not is a guess (the
  // size the page gave, or its full height for the narrow width), put
  // right once it has been drawn so
  const requests: PanelRequest[] = []
  for (const { id, home = "map", size: given, narrow } of panels) {
    const full = measured.get(sizeKey(id, 0)) ?? (home === "map" ? null : given)
    if (!full || !full.width || !full.height) continue
    const hasNarrow = Boolean(narrow && narrow < full.width)
    const slim = hasNarrow
      ? (measured.get(sizeKey(id, 1)) ?? {
          width: narrow!,
          height: full.height,
        })
      : full
    requests.push({
      id,
      sizes: variantsOf(hasNarrow).map(({ width, scale }) => ({
        width: Math.ceil((width ? slim : full).width * scale),
        height: Math.ceil((width ? slim : full).height * scale),
      })),
    })
  }
  const wanted = requests
    .map(
      ({ id, sizes }) =>
        `${id}:${sizes.map((s) => `${s.width}x${s.height}`).join("/")}`
    )
    .join(" ")

  const view = [
    viewState.longitude.toFixed(5),
    viewState.latitude.toFixed(5),
    viewState.zoom.toFixed(3),
    (viewState.pitch ?? 0).toFixed(1),
    (viewState.bearing ?? 0).toFixed(1),
    size.width,
    size.height,
  ].join(" ")

  const place = useEffectEvent(async (isStale: () => boolean) => {
    const element = container.current
    if (!element || !size.width || !size.height) return
    const frameSize = `${size.width}x${size.height}`
    const viewport = new WebMercatorViewport({ ...viewState, ...size })
    const bounds = viewport.getBounds()
    let shapes: WaterShape[]
    try {
      // A tilted map sees far more ground: coarser tiles do for it
      const tilted = (viewState.pitch ?? 0) > 20
      shapes = (
        await waterFeaturesIn(bounds, viewState.zoom - (tilted ? 1 : 0))
      ).filter(holdsData)
    } catch {
      // No coastline, no land to speak of: the panels stay at home
      if (!isStale()) setLayout({ view, size: frameSize, spots: NO_SPOTS })
      return
    }
    if (isStale()) return

    // The sea as a flat picture of everything in view, then, for each
    // cell of the map, whether the ground seen there is sea in the picture
    // (the sea is at sea level, so that is where it is on the screen however
    // the camera is tilted; hills in front of it only hide it)
    const started = performance.now()
    const picture = pictureSize(bounds, viewState.zoom)
    const sea = rasterizeWater(
      [
        ...shapes,
        // Outside the basemap's tiles land and sea cannot be told apart
        ...beyondTiles(bounds).map((ring) => ({
          geometry: { type: "Polygon", coordinates: [ring] },
        })),
      ],
      mercatorMapping(bounds, picture.width, picture.height),
      picture.width,
      picture.height
    )
    const { cols, rows } = gridSize(size.width, size.height)
    let water: Uint8Array | null = null
    if (sea) {
      const mapping = mercatorMapping(bounds, picture.width, picture.height)
      const lattice = new Float32Array(2 * (cols + 1) * (rows + 1))
      for (let r = 0, i = 0; r <= rows; r++)
        for (let c = 0; c <= cols; c++, i += 2) {
          const [lng, lat] = viewport.unproject([c * CELL_PX, r * CELL_PX], {
            targetZ: 0,
          })
          lattice[i] = mapping.x(lng)
          lattice[i + 1] = mapping.y(lat)
        }
      water = sampleWater(
        sea,
        picture.width,
        picture.height,
        lattice,
        cols,
        rows
      )
    }
    if (!water) {
      setLayout({ view, size: frameSize, spots: NO_SPOTS })
      return
    }

    const frame = element.getBoundingClientRect()
    const blocked: Rect[] = Array.from(
      element.querySelectorAll<HTMLElement>("[data-land-avoid]"),
      (control) => {
        const box = control.getBoundingClientRect()
        return {
          x: box.left - frame.left,
          y: box.top - frame.top,
          width: box.width,
          height: box.height,
        }
      }
    )
    const grid = buildGrid({ ...size, water, blocked })
    setLayout((before) => {
      const spots = placePanels(
        grid,
        requests,
        // Where the panels were only matters on the same map: one that has
        // grown (fullscreen) or shrunk lays them out again from the corner
        before?.size === frameSize ? before.spots : undefined
      )
      if (debug)
        console.info(
          `land panels placed in ${(performance.now() - started).toFixed(0)} ms`
        )
      return { view, size: frameSize, spots, grid: debug ? grid : undefined }
    })
  })

  useEffect(() => {
    if (!active) return
    let stale = false
    const timer = window.setTimeout(() => place(() => stale), REST_MS)
    return () => {
      stale = true
      window.clearTimeout(timer)
    }
  }, [active, view, wanted])

  // The camera has moved since the panels were placed
  const moving = active && layout !== null && layout.view !== view

  let homeTop = HOME_TOP_PX
  return (
    <>
      {active && layout?.grid && <GridDebug grid={layout.grid} />}
      {panels.map(({ id, content, home = "map", size: given, narrow }) => {
        const spot = spots.get(id) ?? null
        if (!spot && home !== "map")
          return home ? createPortal(content, home, id) : null

        // How it is drawn: the variant its spot was found for
        const full = measured.get(sizeKey(id, 0)) ?? given
        const hasNarrow = Boolean(narrow && full && narrow < full.width)
        const variant = (spot && variantsOf(hasNarrow)[spot.size]) || {
          width: 0 as const,
          scale: 1,
        }

        let x = HOME_LEFT_PX
        let y = homeTop
        if (spot) ({ x, y } = spot)
        else homeTop += (full?.height ?? 0) + HOME_GAP_PX

        return (
          <div
            key={id}
            ref={(element) => track(id, element)}
            data-land-panel={id}
            data-land-size={variant.width}
            data-testid="land-panel"
            data-placement={spot ? "land" : "home"}
            // The map under the panel must not read this as hovering it
            onPointerMove={(e) => e.stopPropagation()}
            className={cn(
              "map-surface land-surface absolute top-0 left-0 z-10 origin-top-left rounded border px-2.5 py-1.5 text-xs",
              !spot && "max-w-[calc(100%-5rem)]",
              moving && spot && "pointer-events-none opacity-40"
            )}
            style={{
              transform: `translate(${x}px, ${y}px) scale(${variant.scale})`,
              width: variant.width
                ? narrow
                : home === "map"
                  ? undefined
                  : given?.width,
            }}
          >
            <InLandPanelCard value>{content}</InLandPanelCard>
          </div>
        )
      })}
    </>
  )
}

/** The grid drawn over the map: water blue, other taken cells red. */
function GridDebug({ grid }: { grid: LandGrid }) {
  const draw = (canvas: HTMLCanvasElement | null) => {
    const context = canvas?.getContext("2d")
    if (!canvas || !context) return
    const { cols, rows, cell, taken, water } = grid
    canvas.width = cols * cell
    canvas.height = rows * cell
    for (let i = 0; i < taken.length; i++) {
      if (!taken[i]) continue
      context.fillStyle = water[i]
        ? "rgba(0, 90, 255, 0.35)"
        : "rgba(255, 0, 0, 0.35)"
      context.fillRect(
        (i % cols) * cell,
        Math.floor(i / cols) * cell,
        cell,
        cell
      )
    }
  }
  return (
    <canvas
      ref={draw}
      key={grid.taken.length + ":" + grid.taken.reduce((a, b) => a + b, 0)}
      data-testid="land-grid"
      className="pointer-events-none absolute top-0 left-0 z-10"
    />
  )
}
