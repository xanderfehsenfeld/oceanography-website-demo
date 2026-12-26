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
import { RxCross2 } from "react-icons/rx"

import { idle } from "@/lib/idle"
import { cn } from "@/lib/utils"

import { holdsData, waterFeaturesIn } from "../water-mask"
import { setPanelClosed, useClosedPanels } from "./closed-panels"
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
import PanelChips from "./panel-chips"
import {
  DEFAULT_PRIORITY,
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
  /** What it is, in a word or three: the name of its chip and its × */
  title?: string
  /**
   * How important it is (default 3); the land goes to the most important
   * first. 1: the map cannot be read without it (the legend), so it is
   * always on the map. 2: something the reader asked for (their pins).
   * 3: a summary of what is shown. 4: about the page. 5: extra charts.
   */
  priority?: number
  /** What its chip does, when that is not to open the panel's card */
  onChip?: () => void
  /**
   * Where the panel is when it is not on the land. `"map"` (the default):
   * a card at the top of the map, like a legend. An element: somewhere on
   * the page, usually under the map, where the content is drawn as it is,
   * without a card. Null while the page has not made that element yet.
   *
   * On a map that fills the window there is no such place: there every
   * panel that is not on the land, but for those of rank 1, is a chip.
   */
  home?: "map" | HTMLElement | null
  /**
   * For a panel whose home is on the page, and any that can be a chip: its
   * size on the land, px. The height is a first guess, corrected once the panel has been drawn there.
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
/**
 * The most of the free land that panels cover on a map that fills the
 * window, 0 to 1: the map should still look like a map
 */
const LAND_BUDGET = 0.55
/** Width of the panels there, px, so that their column has two straight sides */
export const CARD_WIDTH = 300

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
  /** Whether the panels were on the land then, or only those always shown */
  active: boolean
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
  chips = null,
}: {
  panels: LandPanel[]
  viewState: MapViewState
  /** The map's size, px */
  size: Size
  active: boolean
  /** The map's element: its `[data-land-avoid]` children are kept clear */
  container: RefObject<HTMLElement | null>
  /**
   * For a map that fills the window: where the chips go, and how much of
   * the bottom of the map is taken by them and the controls, px
   */
  chips?: { slot: HTMLElement | null; bottom: number } | null
}) {
  const filling = chips !== null
  /**
   * The width a panel is drawn at on the land, when it is not its content's:
   * a card of rank 1 is as wide as the others, or wider if it asks to be
   */
  const widthOf = ({ size: given, priority }: LandPanel) =>
    filling && priority === 1
      ? Math.max(CARD_WIDTH, given?.width ?? 0)
      : given?.width
  const closed = useClosedPanels()
  /** The panel whose chip was clicked last: shown even with no land for it */
  const [openId, setOpenId] = useState<string | null>(null)
  const canClose = ({ priority = DEFAULT_PRIORITY }: LandPanel) =>
    filling && priority > 1
  const isClosed = (panel: LandPanel) => canClose(panel) && closed.has(panel.id)
  /**
   * On a map that fills the window, a panel of rank 1 whose home is on the
   * page has nowhere else to be: it is always on the map, over the water if
   * it must, and with the panels kept off the land, at the top right
   */
  const isAlways = ({ priority, home = "map" }: LandPanel) =>
    filling && priority === 1 && home !== "map"

  // The button pressed goes away when a card opens or closes: the focus
  // goes to what took its place
  const focusNext = useRef<string | null>(null)
  const close = (id: string) => {
    focusNext.current = id
    setOpenId((open) => (open === id ? null : open))
    setPanelClosed(id, true)
  }
  const choose = (panel: LandPanel) => {
    if (panel.onChip) return panel.onChip()
    if (openId === panel.id) return setOpenId(null)
    focusNext.current = panel.id
    setPanelClosed(panel.id, false)
    setOpenId(panel.id)
  }
  useEffect(() => {
    const id = focusNext.current
    if (!id) return
    focusNext.current = null
    const find = (selector: string) =>
      container.current?.querySelector<HTMLElement>(selector)
    const next =
      openId === id
        ? find(`[data-land-panel="${id}"]`)
        : find(`[data-land-chip="${id}"]`)
    next?.focus({ preventScroll: true })
  }, [openId, closed, container])

  useEffect(() => {
    if (!openId) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) setOpenId(null)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [openId])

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
  const spots = layout?.active === active ? layout.spots : NO_SPOTS

  // What to find room for: each panel at every size it can be drawn at.
  // A size it has been drawn at is known; one it has not is a guess (the
  // size the page gave, or its full height for the narrow width), put
  // right once it has been drawn so
  const requests: PanelRequest[] = []
  for (const panel of panels) {
    const { id, home = "map", size: given, narrow, priority } = panel
    if (isClosed(panel)) continue
    // (A panel at home on the map is drawn there first, and so measured)
    const full =
      measured.get(sizeKey(id, 0)) ??
      (home === "map" && !filling ? null : given)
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
      priority,
      asked: id === openId,
      always: isAlways(panel),
      home: home === "map" ? full : undefined,
      sizes: variantsOf(hasNarrow).map(({ width, scale }) => ({
        width: Math.ceil((width ? slim : full).width * scale),
        height: Math.ceil((width ? slim : full).height * scale),
      })),
    })
  }
  const wanted = requests
    .map(
      ({ id, sizes, asked, always }) =>
        `${id}${asked ? "!" : ""}${always ? "*" : ""}:${sizes.map((s) => `${s.width}x${s.height}`).join("/")}`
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
  // With the panels off the land, only those always shown are placed, and
  // where does not depend on the view
  const hasAlways = requests.some((request) => request.always)
  const placing = active || hasAlways
  const placedFor = active ? view : `${size.width} ${size.height}`

  /** Which cells of the map show water, or null when that is not known */
  const waterInView = async (isStale: () => boolean) => {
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
      return null
    }
    // Each piece of the work waits for the browser to be idle: the map is
    // never held up when it has just been let go
    await idle()
    if (isStale()) return null

    // The sea as a flat picture of everything in view, then, for each
    // cell of the map, whether the ground seen there is sea in the picture
    // (the sea is at sea level, so that is where it is on the screen however
    // the camera is tilted; hills in front of it only hide it)
    const picture = pictureSize(bounds, viewState.zoom)
    const sea = rasterizeWater(
      // Past the edge of the basemap's tiles there is nothing: no map and
      // no data (the model ends well inside them), so that is free too
      shapes,
      mercatorMapping(bounds, picture.width, picture.height),
      picture.width,
      picture.height
    )
    if (!sea) return null
    const { cols, rows } = gridSize(size.width, size.height)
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
    return sampleWater(sea, picture.width, picture.height, lattice, cols, rows)
  }

  const place = useEffectEvent(async (isStale: () => boolean) => {
    const element = container.current
    if (!element || !size.width || !size.height) return
    const frameSize = `${size.width}x${size.height}${active ? "" : " off"}`
    const { cols, rows } = gridSize(size.width, size.height)
    const seen = active ? await waterInView(isStale) : null
    await idle()
    if (isStale()) return
    const started = performance.now()
    // No coastline, no land to speak of: the panels stay at home, all but
    // those always shown, which go to the top right
    const onLand = seen !== null
    const water = seen ?? new Uint8Array(cols * rows)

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
    // Placed here, not in a state updater: React may run those while it
    // renders, and more than once
    const spots = placePanels(
      grid,
      onLand
        ? requests
        : requests.map((request) =>
            request.always ? request : { ...request, sizes: [] }
          ),
      // Where the panels were only matters on the same map: one that has
      // grown (fullscreen) or shrunk lays them out again from the corner
      layout?.size === frameSize ? layout.spots : undefined,
      {
        budget: filling ? LAND_BUDGET : undefined,
        home: { x: HOME_LEFT_PX, y: HOME_TOP_PX, gap: HOME_GAP_PX },
      }
    )
    if (debug)
      console.info(
        `land panels placed in ${(performance.now() - started).toFixed(0)} ms`
      )
    setLayout({
      active,
      view: placedFor,
      size: frameSize,
      spots,
      grid: debug ? grid : undefined,
    })
  })

  useEffect(() => {
    if (!placing) return
    let stale = false
    const timer = window.setTimeout(() => place(() => stale), REST_MS)
    return () => {
      stale = true
      window.clearTimeout(timer)
    }
  }, [active, placing, placedFor, wanted])

  // The camera has moved since the panels were placed
  const moving = active && layout !== null && layout.view !== view

  const spotOf = (panel: LandPanel) =>
    isClosed(panel) ? null : (spots.get(panel.id) ?? null)
  // Until the land has been looked at, no chips: most would go at once
  const chipped =
    !filling || (active && !layout?.active)
      ? []
      : panels.filter((panel) => canClose(panel) && !spotOf(panel))

  let homeTop = HOME_TOP_PX
  return (
    <>
      {active && layout?.grid && <GridDebug grid={layout.grid} />}
      {chips?.slot &&
        createPortal(
          <PanelChips
            panels={chipped.map(({ id, title = id }) => ({ id, title }))}
            openId={openId}
            onChoose={(id) => choose(panels.find((p) => p.id === id)!)}
          />,
          chips.slot
        )}
      {panels.map((panel) => {
        const { id, content, home = "map", size: given, narrow } = panel
        const spot = spotOf(panel)
        /** Open over the map, for want of land */
        const floating = !spot && canClose(panel)
        if (floating && id !== openId) return null
        if (!spot && !floating && home !== "map")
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
        else if (floating)
          // above its chip
          y = Math.max(
            HOME_TOP_PX,
            size.height - chips!.bottom - HOME_GAP_PX - (full?.height ?? 0)
          )
        else homeTop += (full?.height ?? 0) + HOME_GAP_PX

        return (
          <div
            key={id}
            ref={(element) => track(id, element)}
            data-land-panel={id}
            data-land-size={variant.width}
            data-testid="land-panel"
            data-filling={filling || undefined}
            data-placement={spot ? (spot.over ? "over" : "land") : "home"}
            tabIndex={-1}
            // The map under the panel must not read this as hovering it
            onPointerMove={(e) => e.stopPropagation()}
            className={cn(
              "map-surface land-surface absolute top-0 left-0 z-10 origin-top-left rounded border px-2.5 py-1.5 text-xs outline-none",
              // over the others, and never taller than the map
              floating && "z-[15] overflow-y-auto",
              !spot && "max-w-[calc(100%-5rem)]",
              moving && spot && "pointer-events-none opacity-40"
            )}
            style={{
              transform: `translate(${x}px, ${y}px) scale(${variant.scale})`,
              width: variant.width
                ? narrow
                : // At home too, on a map that fills the window: at another
                  // width its height is another, and a card that fits the
                  // land only as it is at home goes back and forth for ever
                  spot || floating || filling
                  ? widthOf(panel)
                  : undefined,
              maxHeight: floating
                ? Math.max(120, size.height - chips!.bottom - 2 * HOME_TOP_PX)
                : undefined,
            }}
          >
            {canClose(panel) && (
              <button
                type="button"
                title="Close"
                aria-label={`Close ${panel.title ?? id}`}
                onClick={() => close(id)}
                className="float-right -mt-0.5 -mr-1.5 ml-1 cursor-pointer rounded p-1 opacity-60 hover:bg-map-panel-foreground/12 hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-map-panel-ring focus-visible:outline-none"
              >
                <RxCross2 />
              </button>
            )}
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
