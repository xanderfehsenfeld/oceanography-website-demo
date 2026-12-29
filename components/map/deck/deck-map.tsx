"use client"

import {
  ComponentProps,
  ReactNode,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react"
import {
  DirectionalLight,
  AmbientLight,
  FlyToInterpolator,
  LayersList,
  LightingEffect,
  LinearInterpolator,
  MapView,
  MapViewState,
  PickingInfo,
  Viewport,
  WebMercatorViewport,
} from "@deck.gl/core"
import { SolidPolygonLayer } from "@deck.gl/layers"
import DeckGL, { DeckGLRef } from "@deck.gl/react"
import { useSearchParams } from "next/navigation"
import { useTheme } from "next-themes"
import {
  LuBox,
  LuCompass,
  LuMinus,
  LuPanelsTopLeft,
  LuPlus,
  LuType,
  LuWaves,
} from "react-icons/lu"
import { RxEnterFullScreen, RxExitFullScreen } from "react-icons/rx"

import type { Held } from "@/lib/ocean/held"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { ModeToggle } from "@/components/theme-toggle"
import { useReducedMotion } from "@/app/interactive/ocean/_shared/useReducedMotion"

import { Attribution } from "../attribution"
import MapScale, { MapBounds } from "../map-scale"
import {
  BASEMAP_TILES,
  basemapColors,
  basemapLayers,
  type RGBA,
} from "./basemap"
import {
  BathymetryMode,
  DEEP_WATER_SHADE,
  SEA_FLOOR_COLOR,
  SEA_FLOOR_MIN_M,
  WATER_TINT,
} from "./bathymetry"
import { fieldLayer, type FieldSpec } from "./field-layer"
import LandOverlay, { CARD_WIDTH, type LandPanel } from "./land/land-overlay"
import { heldZooms, holdView, keepWestOf } from "./hold-view"
import { MapFrameContext, useWideWindow } from "./land/map-frame"
import { effectiveZoom, placeLabelLayers } from "./place-labels"
import {
  depthZ,
  ELEVATION_SOURCE,
  LOW_GROUND_Z,
  reliefForZoom,
  TERRAIN_EXAGGERATION,
  TerrainTilesLayer,
} from "./terrain"
import { usePlaceLabels, usePlaceNamesChoice } from "./use-places"
import {
  useLandPanelsChoice,
  useSeaFloorChoice,
  useTerrainMode,
} from "./use-terrain-mode"
import { turned, useOrbit } from "./use-orbit"
import { stackLayers, waterMaskLayer } from "./water-mask"

export const MAX_BOUNDS = {
  north: 51.67131229155612,
  // a little inside the tile set, which reaches 43.5 N, and south of the
  // ocean model's grid (44.2 N)
  south: 43.7,
  east: -117.89978027343751,
  west: -127.10083007812501,
}
/**
 * deck.gl's zoom uses 512 px tiles, Leaflet's 256 px, so the same number is
 * twice as close in deck.gl. Pages give zooms in the site's original
 * (Leaflet) scale; convert with these.
 */
export const toDeckZoom = (siteZoom: number) => siteZoom - 1
export const toSiteZoom = (deckZoom: number) => deckZoom + 1

// Same limits as the Leaflet maps had (7 - 15), in deck.gl's scale
const MIN_ZOOM = toDeckZoom(7)
const MAX_ZOOM = toDeckZoom(15)
const MAX_PITCH = 60
export const DEFAULT_3D_PITCH = 45
/**
 * Depth settings for things drawn at sea level (drifters, tracks). Overlaps
 * between them have equal depth and z-fight, so which is on top flickers
 * frame to frame. Test against the depth buffer (so land still hides them)
 * but don't write to it, so overlaps always follow the fixed draw order.
 */
export const SEA_LEVEL_OVERLAY = { depthWriteEnabled: false } as const

/** Zooms closer together than this are the same */
const AT_HOME = 1e-3
/** How long the camera takes to tilt for a map of heights */
const TILT_MS = 900
const ZOOM_STEPS = new LinearInterpolator(["longitude", "latitude", "zoom"])

/** Gap kept between a fullscreen scale and the controls at its ends, px */
const SCALE_CLEARANCE = 16
// How far off a point the pointer may be and still find it, px: the
// drifters are small dots
const PICKING_RADIUS = 4
/** At most this often is the hover re-picked while the pointer is still */
const HOVER_REFRESH_MS = 250

/**
 * deck.gl puts the far clipping plane just past the ground (z = 0). The sea
 * floor lies below it, by more than the camera's own height once zoomed in,
 * and was clipped away in the flat view: the page's background showed
 * where the water should be. The far plane is pushed well past the deepest
 * floor instead. (Depth precision near the ground depends on the near
 * plane, not the far one, so this costs nothing there.)
 */
const MAP_VIEW = new MapView({ id: "map", repeat: false, farZMultiplier: 60 })

/** Mask of the basemap's sea: the terrain is cut out along it */
export const SEA_MASK_ID = "sea-mask"
/** Mask of all the basemap's water: data layers are clipped to it */
export const WATER_MASK_ID = "water-mask"
/**
 * Height of the flat water surface under the terrain, in the mesh's
 * (exaggerated) metres: a little under the low ground, which must stay
 * above it where the basemap has land.
 */
const WATER_SURFACE_Z = LOW_GROUND_Z - 2
const [, TILES_SOUTH, TILES_EAST, TILES_NORTH] = BASEMAP_TILES.bounds
// Under the sea floor when that is drawn: what shows where a floor tile is
// still loading, or where the tile set has none
const WATER_BACKDROP_Z = SEA_FLOOR_MIN_M * TERRAIN_EXAGGERATION - 10
// The flat sea reaches far past the tile set to the west, where there is
// only ocean, so a wide map never runs out of water. (Past the other edges
// the map's background shows: there is no telling land from sea there.)
const FAR_WEST = -179
const waterRectangle = (z: number) => [
  [
    [FAR_WEST, TILES_SOUTH, z],
    [TILES_EAST, TILES_SOUTH, z],
    [TILES_EAST, TILES_NORTH, z],
    [FAR_WEST, TILES_NORTH, z],
  ],
]
const WATER_SURFACE = waterRectangle(WATER_SURFACE_Z)

// Hillshade lighting: brightness = ambient + sun * cos(angle to sun).
// `flat` is the brightness of level ground. Light mode's land colour is
// already near white, so it sits a little below 1 to leave headroom for
// sun-facing slopes instead of clipping them all to pure white.
const SUN_DIRECTION: [number, number, number] = [1, -1, -1.2]
const FLAT_LAMBERT = 1.2 / Math.hypot(...SUN_DIRECTION)
const makeLighting = ({ flat, sun }: { flat: number; sun: number }) =>
  new LightingEffect({
    ambient: new AmbientLight({
      color: [255, 255, 255],
      intensity: flat - sun * FLAT_LAMBERT,
    }),
    // Sun from the north-west, like a classic hillshade
    sun: new DirectionalLight({
      color: [255, 255, 255],
      intensity: sun,
      direction: SUN_DIRECTION,
    }),
  })
// Presets only: the effect itself is built per theme inside DeckMap. deck.gl
// keeps the first LightingEffect it is given and copies later ones' lights
// into it, so two long-lived instances swapped back and forth stop having
// any effect after the first switch (the map kept the other theme's
// lighting). A new instance on every theme change is always applied.
const LIGHTING = {
  light: { flat: 0.93, sun: 0.4 },
  dark: { flat: 1, sun: 0.55 },
}
const TERRAIN_MATERIAL = {
  ambient: 1,
  diffuse: 1,
  // Not 0, though there is no gloss: the shader takes pow(x, shininess), and
  // pow(0, 0) is NaN on some GPUs, which drew steep slopes in black
  shininess: 1,
  specularColor: [0, 0, 0] as [number, number, number],
}

/** A field as it is passed between components: its arrays held (held.ts) */
export type HeldFieldSpec = Omit<
  FieldSpec,
  "values" | "valuesNext" | "within"
> & {
  values: Held<Float32Array> | null
  valuesNext?: Held<Float32Array> | null
  within?: Held<Float32Array> | null
  /**
   * A field of one depth, m, and not of the floor: a level sheet at that
   * depth, with the bare floor rising through it where it is shallower
   */
  depth?: number
}

export interface DeckMapRenderContext {
  isDark: boolean
  viewState: MapViewState
}

export interface DeckMapProps {
  initialLat: number
  initialLong: number
  /** Initial zoom, in the site's (Leaflet) zoom scale */
  zoom: number
  /** The latitude and longitude scales along the map's edges */
  showScale?: boolean
  /** Initial camera pitch in degrees (0 = straight down). */
  initialPitch?: number
  /**
   * For a map that shows heights some of the time: when this turns on the
   * camera tilts, and when it turns off it looks straight down again. In
   * between, the reader can turn it as on any map.
   */
  tilted?: boolean
  /**
   * Data layers, drawn on top of the terrain and only over water: each is
   * clipped to the basemap's water, per pixel, so nothing is ever painted
   * over land (see water-mask.ts).
   */
  layers?: (context: DeckMapRenderContext) => LayersList
  /**
   * Layers drawn last and not clipped: map furniture such as the reticule,
   * which shows over land too.
   */
  overlayLayers?: (context: DeckMapRenderContext) => LayersList
  onHover?: (info: PickingInfo) => void
  onClick?: (info: PickingInfo) => void
  /**
   * What the pointer is over, decided by the page from its own hover state.
   * It picks the cursor: `grab` at rest, `pointer` over something clickable,
   * `grabbing` while dragging. (deck.gl's own `isHovering` cannot be used:
   * it is always true, because the terrain is pickable.)
   */
  hoverTarget?: "none" | "clickable"
  /**
   * When this changes while the pointer rests on the map, the map picks
   * again at the pointer and calls `onHoverRefresh`. deck.gl only reports
   * hover on pointer movement, so without this a drifter that moves out
   * from under a still pointer during playback leaves a stale cursor and
   * tooltip. Use it to drop a hover that is no longer true, not to start a
   * new one: things passing under a still pointer would make the cursor
   * flicker.
   */
  hoverRefreshKey?: unknown
  onHoverRefresh?: (info: PickingInfo) => void
  /**
   * The map has gone fullscreen or back, and with it the element round it that
   * has `data-fullscreen-frame`, if there is one. Where a page cannot go
   * fullscreen (iPhones) this is all that happens: the page is to lay that
   * element over the window.
   */
  onFullscreenChange?: (isFullscreen: boolean) => void
  /**
   * Opens filling the window, for a link to it. A page cannot go fullscreen
   * by itself, so it is laid out as where that is not possible at all.
   */
  startsFullscreen?: boolean
  /** Called when the user starts/stops dragging, zooming or rotating. */
  onInteractingChange?: (isInteracting: boolean) => void
  onPointerLeave?: () => void
  onViewStateChange?: (viewState: MapViewState) => void
  /** Called with the current viewport after every move or resize. */
  onViewportChange?: (viewport: WebMercatorViewport) => void
  /**
   * The sea floor under the water, where the terrain tiles have depths:
   * `on` (the default), `subtle` for a quieter floor, `off` for the plain
   * sea, without the button that toggles it. For maps whose data is a
   * field that covers the water anyway.
   */
  bathymetry?: BathymetryMode
  /**
   * The sea floor is drawn this many times deeper than on other maps, for what
   * is shown between the surface and the floor (a cross-section). The land
   * stays as it is.
   */
  depthScale?: number
  /**
   * A field that belongs to the sea floor (bottom oxygen, say). Where the
   * tile set has the floor and the reader has it switched on, the field is
   * drawn on the floor's relief; otherwise flat on the water like any other
   * field. Needs `bathymetry` on.
   */
  floorField?: HeldFieldSpec | null
  /**
   * Names of the water bodies on the map (see place-labels.ts), with the
   * button that hides them. On by default; `false` for a map that has no
   * room for them.
   */
  placeLabels?: boolean
  /**
   * Holds the map to this area, seen flat from above, as a figure in an
   * article: always all of it whatever the map's size, with no panning,
   * zooming (but see `zoomable`), tilting or buttons. The page scrolls under a finger or the
   * wheel as over any picture. Hovering and tapping still work.
   */
  fixedBounds?: MapBounds
  /**
   * With `fixedBounds`: the reader can zoom in some way and then pan, still
   * flat and never past what the whole view shows (hold-view.ts). The page
   * keeps the plain wheel; zooming is by buttons, double click, pinch, or
   * the wheel with Ctrl or Cmd.
   */
  zoomable?: boolean
  /**
   * With `zoomable`: the part of `fixedBounds` the map opens on. Zooming out
   * shows the rest.
   */
  openingBounds?: MapBounds | null
  /**
   * The map opens filled with this area, `initialLat` in its middle, in place
   * of at `initialLong` and `zoom`; again when its size changes, until the
   * reader moves it or while it `staysPut`. A constant: a new object fits the map again.
   */
  fillBounds?: MapBounds
  /**
   * Draw the latitude/longitude scales over the map in fullscreen. Turn off
   * for maps with their own overlays along the edges (e.g. a colour bar).
   */
  fullscreenScale?: boolean
  /** The map credits as one short line and a button for the rest (small maps) */
  compactAttribution?: boolean
  /** The line along the sea's edge, when it is not to be the basemap's */
  coastline?: { color: RGBA; width: number }
  /** Panel docked to the bottom of the map (time slider, etc). */
  controls?: ReactNode
  /**
   * Tailwind classes for the map's height (min-h and max-h; the default is
   * 80% of the window). For pages whose docked panel is tall.
   */
  heightClassName?: string
  /**
   * Absolutely positioned overlays inside the map (tooltips, popups). Pass a
   * function to position things using the current viewport.
   */
  overlay?: ReactNode | ((context: { viewport: Viewport }) => ReactNode)
  /**
   * Legend, switches, charts: things that go with the map but are not its
   * main controls. Each is drawn on the land, where it covers no data, when
   * the view has a free place for it, and at its home otherwise
   * (see land/land-overlay.tsx). The land goes to the most important first
   * (`priority`, then the order given).
   */
  landPanels?: LandPanel[]
  /**
   * What to fly to: whenever its `key` changes, the camera moves so that
   * `bounds` fill the part of the map that nothing covers. Back to where the
   * map opened when it becomes null, unless `staysPut`.
   */
  focus?: MapFocus | null
  /**
   * Without a `focus` the camera stays where it is, whatever opens or closes
   * on the map. Once this is no longer
   * so, it goes back to where the map opened.
   */
  staysPut?: boolean
  /**
   * A panel over two fifths of the map, on its right. The controls, the credits and the land panels
   * keep clear of it. Only on a map that fills the window.
   */
  sidePanel?: ReactNode
  /** A bar along the whole bottom, under the controls and the side panel */
  footer?: ReactNode
  /** The page's own switches, under the map's buttons at the top left */
  switches?: MapSwitch[]
  /**
   * The map is in a text that scrolls: the plain wheel, and a finger moved up
   * or down, scroll the page. Zooming is by double click, pinch, or the wheel
   * with Ctrl or Cmd. In fullscreen it is a map like any other.
   */
  isInArticle?: boolean
  /** The camera circles slowly round the middle of the map */
  isOrbiting?: boolean
  /** The reader has taken hold of the camera: `isOrbiting` is to go off */
  onOrbitEnd?: () => void
}

/** Where a map looks, its zoom in the site's scale */
export interface MapCamera {
  lat: number
  lng: number
  zoom: number
}

export interface MapFocus {
  key: string
  bounds: MapBounds
  /** Camera pitch in degrees (0 = straight down). When only this changes the
   * map is tilted where it is */
  pitch?: number
  /** Camera bearing in degrees: the direction that is up on the screen */
  bearing?: number
  /** Points, [lng, lat], to fill the map with instead of the corners of
   * `bounds`: a slanting line leaves two of those empty */
  points?: [number, number][]
  /** How much of the top of the map something covers, px */
  coveredTop?: number
  /** The closest the camera goes, deck.gl's zoom, for what is very small */
  maxZoom?: number
}

export interface MapSwitch {
  label: string
  /** What a click does now: "Hide the river plumes" */
  title: string
  icon: ReactNode
  isOn: boolean
  onToggle: () => void
}

/** A map narrower than this keeps its land panels at home, px */
const LAND_PANELS_MIN_WIDTH = 340

const clampViewState = (viewState: MapViewState): MapViewState => ({
  ...viewState,
  longitude: Math.min(
    MAX_BOUNDS.east,
    Math.max(MAX_BOUNDS.west, viewState.longitude)
  ),
  latitude: Math.min(
    MAX_BOUNDS.north,
    Math.max(MAX_BOUNDS.south, viewState.latitude)
  ),
})

/**
 * The camera a link asks for with `lat`, `lng` and (optionally) `zoom`, the
 * zoom in the site's scale; null when the link has none, or nonsense.
 */
export function linkedView(params: { get(name: string): string | null }) {
  const number = (name: string) => {
    const value = params.get(name)
    return value === null || value.trim() === "" ? NaN : Number(value)
  }
  const latitude = number("lat")
  const longitude = number("lng")
  if (
    !(latitude >= MAX_BOUNDS.south && latitude <= MAX_BOUNDS.north) ||
    !(longitude >= MAX_BOUNDS.west && longitude <= MAX_BOUNDS.east)
  )
    return null
  const zoom = number("zoom")
  return {
    latitude,
    longitude,
    zoom: Number.isFinite(zoom)
      ? Math.min(toSiteZoom(MAX_ZOOM), Math.max(toSiteZoom(MIN_ZOOM), zoom))
      : undefined,
  }
}

/**
 * The flat camera that shows all of `bounds` on a map of this size, above
 * the `bottom` pixels that something else covers.
 */
export function viewOfBounds(
  { west, south, east, north }: MapBounds,
  size: { width: number; height: number },
  bottom = 0
) {
  const { latitude, longitude, zoom } = new WebMercatorViewport(size).fitBounds(
    [
      [west, south],
      [east, north],
    ],
    {
      padding: {
        top: 0,
        left: 0,
        right: 0,
        // on a map hardly taller than that there is nothing left to fit
        bottom: Math.min(bottom, size.height / 2),
      },
    }
  )
  return { latitude, longitude, zoom, pitch: 0, bearing: 0 }
}

/**
 * The flat camera that fills a map of this size with `bounds`, showing nothing
 * beyond them to the west, north or south: all of their width, in the part
 * left by what covers the map's `right` and `bottom`, px, with `latitude` in
 * its middle. Where that is further out than the map goes, their east.
 */
export function viewToFill(
  { west, south, east, north }: MapBounds,
  latitude: number,
  size: { width: number; height: number },
  covered: { right: number; bottom: number }
) {
  // On a small map something must be left
  const width = Math.max(80, size.width - covered.right)
  const middle = Math.max(80, size.height - covered.bottom) / 2
  const at = { ...size, longitude: east, latitude }
  const widthZoom = Math.log2((width * 360) / (512 * (east - west)))
  const fitted = new WebMercatorViewport({ ...at, zoom: widthZoom })
  const [, y] = fitted.project([east, latitude])
  const toNorth = y - fitted.project([east, north])[1]
  const toSouth = fitted.project([east, south])[1] - y
  const zoom = Math.min(
    MAX_ZOOM,
    Math.max(
      MIN_ZOOM,
      widthZoom + Math.max(0, Math.log2(middle / Math.min(toNorth, toSouth)))
    )
  )
  const view = new WebMercatorViewport({ ...at, zoom }).panByPosition(
    [east, latitude],
    [width, middle]
  )
  return {
    longitude: view.longitude ?? east,
    latitude: view.latitude ?? latitude,
    zoom,
    pitch: 0,
    bearing: 0,
  }
}

/** Kept clear round what the map flies to, px; on the left are the buttons */
const FOCUS_MARGIN = { left: 76, top: 36, right: 36, bottom: 36 }
/** Closer than this the model's cells are all there is to see */
const FOCUS_MAX_ZOOM = 12
const FLIGHT_MS = 1800

/**
 * The camera that shows `bounds` in the middle of the part of the map that
 * is left by what covers its `right` and `bottom`, px.
 */
export function viewOfFocus(
  {
    bounds: { west, south, east, north },
    pitch = 0,
    bearing = 0,
    points = [
      [west, south],
      [west, north],
      [east, south],
      [east, north],
    ],
    coveredTop = 0,
    maxZoom = FOCUS_MAX_ZOOM,
  }: Omit<MapFocus, "key">,
  size: { width: number; height: number },
  covered: { right: number; bottom: number }
) {
  const left = FOCUS_MARGIN.left
  const top = FOCUS_MARGIN.top + coveredTop
  // On a small map the margins must leave something
  const width = Math.max(80, size.width - left - covered.right - FOCUS_MARGIN.right)
  const height = Math.max(
    80,
    size.height - top - covered.bottom - FOCUS_MARGIN.bottom
  )
  // How large they are, seen from straight above with the map turned
  const above = new WebMercatorViewport({
    width,
    height,
    longitude: (west + east) / 2,
    latitude: (south + north) / 2,
    zoom: MIN_ZOOM,
    bearing,
  })
  const at = points.map((point) => above.project(point))
  const [x0, x1] = extent(at.map(([x]) => x))
  const [y0, y1] = extent(at.map(([, y]) => y))
  const fits =
    MIN_ZOOM +
    Math.log2(
      Math.min(width / Math.max(x1 - x0, 1e-6), height / Math.max(y1 - y0, 1e-6))
    )
  const zoom = Math.min(maxZoom, Math.max(MIN_ZOOM, fits))
  const middle = above.unproject([(x0 + x1) / 2, (y0 + y1) / 2])
  // Then so that its middle is in the middle of that part, however tilted
  const { longitude, latitude } = new WebMercatorViewport({
    ...size,
    longitude: middle[0],
    latitude: middle[1],
    zoom,
    pitch,
    bearing,
  }).panByPosition(middle, [left + width / 2, top + height / 2])
  return {
    longitude: longitude ?? middle[0],
    latitude: latitude ?? middle[1],
    zoom,
    pitch,
    bearing,
  }
}

const extent = (values: number[]) => [Math.min(...values), Math.max(...values)]

/** Visible bounds for the scale axes; null when the camera is tilted/rotated. */
const getAxisBounds = (
  viewState: MapViewState,
  size: { width: number; height: number }
): MapBounds | null => {
  if (!size.width || !size.height) return null
  if ((viewState.pitch ?? 0) > 2 || Math.abs(viewState.bearing ?? 0) > 1)
    return null
  const viewport = new WebMercatorViewport({ ...viewState, ...size })
  const [west, south, east, north] = viewport.getBounds()
  return { west, south, east, north }
}

function DeckMap({
  initialLat,
  initialLong,
  zoom,
  showScale = true,
  initialPitch = DEFAULT_3D_PITCH,
  tilted = false,
  layers,
  overlayLayers,
  onHover,
  onClick,
  hoverTarget = "none",
  hoverRefreshKey,
  onHoverRefresh,
  onInteractingChange,
  onFullscreenChange,
  startsFullscreen = false,
  onPointerLeave,
  onViewStateChange,
  onViewportChange,
  bathymetry = "on",
  depthScale = 1,
  floorField: heldFloorField,
  placeLabels = true,
  fixedBounds,
  openingBounds,
  fillBounds,
  zoomable = false,
  compactAttribution = false,
  coastline,
  fullscreenScale = true,
  controls,
  heightClassName = "max-h-[80vh] min-h-[80vh]",
  overlay,
  landPanels: givenPanels,
  switches,
  focus = null,
  staysPut = false,
  sidePanel,
  footer,
  isInArticle = false,
  isOrbiting = false,
  onOrbitEnd,
}: DeckMapProps) {
  // On a page whose map fills the window, the map is as large as the frame
  // the page puts round it; on a phone it is a block like any other
  const frame = useContext(MapFrameContext)
  const isWide = useWideWindow()
  const fillsWindow = frame !== null && isWide
  // Beside a side panel there is room for what is shown, not for the page's
  // own card as well
  const landPanels =
    fillsWindow && !sidePanel
    ? [...(givenPanels ?? []), ...frame.panels]
    : givenPanels

  const { resolvedTheme } = useTheme()
  const isDark = resolvedTheme === "dark"

  // A link can say where the map opens (?lat=47.6&lng=-122.95&zoom=10, zoom
  // in the site's scale): search results for places are such links
  const searchParams = useSearchParams()
  const linked = fixedBounds ? null : linkedView(searchParams)
  const [camera, setViewState] = useState<MapViewState>({
    latitude: linked?.latitude ?? initialLat,
    longitude: linked?.longitude ?? initialLong,
    zoom: toDeckZoom(linked?.zoom ?? zoom),
    pitch: initialPitch,
    bearing: 0,
    minZoom: MIN_ZOOM,
    maxZoom: MAX_ZOOM,
    maxPitch: MAX_PITCH,
  })

  // Following such a link while already on the map moves it there
  const linkedKey = linked
    ? `${linked.latitude},${linked.longitude},${linked.zoom}`
    : null
  const [followedLink, setFollowedLink] = useState(linkedKey)
  if (linkedKey !== followedLink) {
    setFollowedLink(linkedKey)
    if (linked)
      setViewState((vs) => ({
        ...vs,
        latitude: linked.latitude,
        longitude: linked.longitude,
        zoom: toDeckZoom(linked.zoom ?? toSiteZoom(vs.zoom)),
        transitionDuration: 1200,
        transitionInterpolator: new FlyToInterpolator(),
      }))
  }

  // ── tilting for heights ───────────────────────────────────────────────────
  const reducedMotion = useReducedMotion()
  const [wasTilted, setWasTilted] = useState(tilted)
  if (tilted !== wasTilted) {
    setWasTilted(tilted)
    setViewState((vs) => ({
      ...vs,
      pitch: tilted ? DEFAULT_3D_PITCH : 0,
      bearing: 0,
      transitionDuration: reducedMotion ? 0 : TILT_MS,
      transitionInterpolator: new FlyToInterpolator(),
    }))
  }

  // ── fullscreen ────────────────────────────────────────────────────────────
  const mapContainerRef = useRef<HTMLDivElement>(null)
  const [isFullscreen, setIsFullscreen] = useState(startsFullscreen)

  useEffect(() => {
    const onChange = () =>
      setIsFullscreen(
        // the map's own element, or the frame it fills
        !!document.fullscreenElement?.contains(mapContainerRef.current)
      )
    document.addEventListener("fullscreenchange", onChange)
    return () => document.removeEventListener("fullscreenchange", onChange)
  }, [])

  const tellFullscreen = useEffectEvent(() =>
    onFullscreenChange?.(isFullscreen)
  )
  useEffect(() => tellFullscreen(), [isFullscreen])

  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen()
    else if (isFullscreen) setIsFullscreen(false)
    else {
      const map = mapContainerRef.current
      // The frame also holds the page's text, which comes along
      const whole = fillsWindow && map?.closest("[data-map-frame]")
      const frame = map?.closest("[data-fullscreen-frame]")
      const element = whole || frame || map
      if (element?.requestFullscreen) element.requestFullscreen()
      else if (frame) setIsFullscreen(true)
    }
  }

  // ── size (for the scale axes) ──────────────────────────────────────────────
  const [size, setSize] = useState({ width: 0, height: 0 })
  useEffect(() => {
    const el = mapContainerRef.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) =>
      setSize({
        width: entry.contentRect.width,
        height: entry.contentRect.height,
      })
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  // What is docked at the map's bottom: the credits, the controls
  const bottomRef = useRef<HTMLDivElement>(null)
  const [bottomHeight, setBottomHeight] = useState(0)
  useEffect(() => {
    const bottom = bottomRef.current
    if (!(fillsWindow || fixedBounds || fillBounds) || !bottom) return
    const observer = new ResizeObserver(() =>
      setBottomHeight(bottom.offsetHeight)
    )
    observer.observe(bottom)
    return () => observer.disconnect()
  }, [fillsWindow, fixedBounds, fillBounds])

  // How much of the map the side panel covers
  const sideRef = useRef<HTMLDivElement>(null)
  const [measuredSide, setSideWidth] = useState(0)
  const hasSide = fillsWindow && Boolean(sidePanel)
  const sideWidth = hasSide ? measuredSide : 0
  useEffect(() => {
    const side = sideRef.current
    if (!hasSide || !side) return
    const observer = new ResizeObserver(() => setSideWidth(side.offsetWidth))
    observer.observe(side)
    return () => observer.disconnect()
  }, [hasSide])

  // ── opening filled with an area ───────────────────────────────────────────
  // Not from what is on the map at the moment: a card that is closed, or a
  // side panel that opens, must not move it
  const columnWidth = fillsWindow ? CARD_WIDTH + SCALE_CLEARANCE : 0
  const filled = useMemo(
    () =>
      fillBounds && size.width && size.height
        ? viewToFill(fillBounds, initialLat, size, {
            right: columnWidth,
            bottom: bottomHeight,
          })
        : null,
    [fillBounds, initialLat, size, columnWidth, bottomHeight]
  )
  // The view it was last filled with; false when a link said where to open
  const [filledWith, setFilledWith] = useState<typeof filled | false>(
    linked ? false : null
  )
  const isUnmoved =
    filledWith === null ||
    (filledWith !== false &&
      camera.longitude === filledWith.longitude &&
      camera.latitude === filledWith.latitude &&
      camera.zoom === filledWith.zoom &&
      camera.pitch === 0 &&
      camera.bearing === 0)
  if (filled && filled !== filledWith && isUnmoved && !staysPut) {
    setFilledWith(filled)
    setViewState((vs) => ({ ...vs, ...filled, transitionDuration: 0 }))
  }

  // ── flying to what the page points at ─────────────────────────────────────
  const hasFlown = useRef(false)
  const flownAt = useRef(-Infinity)
  const fly = useEffectEvent(() => {
    if (!focus && (staysPut || !hasFlown.current)) return
    hasFlown.current = focus !== null
    const to: MapViewState = focus
      ? viewOfFocus(focus, size, {
          // The page's cards stand where a side panel would be
          right: hasSide ? sideWidth : columnWidth,
          bottom: bottomRef.current?.offsetHeight ?? 0,
        })
      : filled ?? {
          latitude: initialLat,
          longitude: initialLong,
          zoom: toDeckZoom(zoom),
          pitch: initialPitch,
          bearing: 0,
        }
    setViewState((vs) => ({
      ...vs,
      ...to,
      transitionDuration: reducedMotion ? 0 : FLIGHT_MS,
      transitionInterpolator: new FlyToInterpolator({ curve: 1.3 }),
      transitionEasing: (t: number) => t * t * (3 - 2 * t),
    }))
  })
  const focusKey = focus?.key ?? null
  const hasSize = size.width > 0
  // Again when the side panel opens, which leaves less of the map
  const footerRef = useRef<HTMLDivElement>(null)
  const [footerHeight, setFooterHeight] = useState(0)
  const hasFooter = Boolean(footer)
  useEffect(() => {
    const bar = footerRef.current
    if (!hasFooter || !bar) return
    const observer = new ResizeObserver(() => setFooterHeight(bar.offsetHeight))
    observer.observe(bar)
    return () => observer.disconnect()
  }, [hasFooter])
  const isSideMeasured = !hasSide || sideWidth > 0
  useEffect(() => {
    if (!hasSize || !isSideMeasured) return
    fly()
    flownAt.current = performance.now()
  }, [focusKey, hasSize, hasSide, isSideMeasured])
  const goBack = useEffectEvent(() => {
    if (!focus && !staysPut) fly()
  })
  useEffect(() => goBack(), [staysPut])
  const focusPitch = focus?.pitch
  const tiltedFor = useRef(focusKey)
  const tilt = useEffectEvent(() => {
    const isSame = tiltedFor.current === focusKey
    tiltedFor.current = focusKey
    if (!isSame || focusPitch === undefined || !hasFlown.current) return
    // Still on the way there: on to the same place, tilted
    if (performance.now() - flownAt.current < FLIGHT_MS) return fly()
    setViewState((vs) => ({
      ...vs,
      pitch: focusPitch,
      transitionDuration: reducedMotion ? 0 : FLIGHT_MS / 2,
      transitionInterpolator: new LinearInterpolator(["pitch"]),
      transitionEasing: (t: number) => t * t * (3 - 2 * t),
    }))
  })
  useEffect(() => tilt(), [focusKey, focusPitch])
  // A page can make its map smaller for what it flies to (Ask the Data on a
  // phone): then to the middle of the new size. Not later, when the reader may
  // have moved the map: a phone's own bars change its size too
  useEffect(() => {
    if (focusKey && performance.now() - flownAt.current < FLIGHT_MS) fly()
  }, [focusKey, size.width, size.height])

  // A figure's whole view, and whether its reader has zoomed in from it
  const home = useMemo(() => {
    if (!fixedBounds || !size.width || !size.height) return null
    const view = viewOfBounds(fixedBounds, size, bottomHeight)
    return zoomable ? keepWestOf(view, size.width, TILES_EAST) : view
  }, [fixedBounds, zoomable, size, bottomHeight])
  // Where it opens, until the reader moves it
  const opening = useMemo(
    () =>
      home && zoomable && openingBounds
        ? holdView(viewOfBounds(openingBounds, size, bottomHeight), home, size)
        : home,
    [home, zoomable, openingBounds, size, bottomHeight]
  )
  // The reader's own view, the whole one, or still the one it opened on
  const [look, setLook] = useState<"opening" | "whole" | "own">("opening")
  const lookOf = (view: { zoom: number }) =>
    home && view.zoom > home.zoom + AT_HOME ? "own" : "whole"
  const pointerType = useRef("")
  const viewState = useMemo<MapViewState>(() => {
    if (!home) return camera
    if (!zoomable) return { ...camera, ...home }
    return {
      ...camera,
      ...home,
      ...(look === "opening" && opening),
      ...(look === "own" && holdView(camera, home, size)),
      ...heldZooms(home),
    }
  }, [camera, home, opening, zoomable, look, size])
  const zoomedIn = !!home && lookOf(viewState) === "own"

  const zoomBy = (step: number) => {
    if (!home) return
    const view = holdView(
      { ...viewState, zoom: viewState.zoom + step },
      home,
      size
    )
    setLook(lookOf(view))
    setViewState({
      ...viewState,
      ...view,
      transitionDuration: 250,
      transitionInterpolator: ZOOM_STEPS,
    })
  }

  // The plain wheel scrolls the page past a figure: deck.gl, which would
  // zoom and stop the page, only gets to see it with Ctrl or Cmd (a pinch
  // on a trackpad arrives as Ctrl too)
  const scrollsPage = zoomable || (isInArticle && !isFullscreen)
  useEffect(() => {
    const el = mapContainerRef.current
    if (!scrollsPage || !el) return
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) e.stopPropagation()
    }
    el.addEventListener("wheel", onWheel, { capture: true, passive: true })
    return () => el.removeEventListener("wheel", onWheel, { capture: true })
  }, [scrollsPage])

  // ── circling ──────────────────────────────────────────────────────────────
  useOrbit(isOrbiting, mapContainerRef, (ms) =>
    setViewState((vs) => ({
      ...vs,
      bearing: turned(vs.bearing ?? 0, ms),
      transitionDuration: 0,
    }))
  )

  // ── fullscreen scales: only as long as the space between the controls ─────
  const topLeftRef = useRef<HTMLDivElement>(null)
  const topRightRef = useRef<HTMLDivElement>(null)
  const [scaleInsets, setScaleInsets] = useState<{
    horizontal: { insetStart: number; insetEnd: number }
    vertical: { insetStart: number; insetEnd: number }
  } | null>(null)
  const showFullscreenScale = (isFullscreen || fillsWindow) && fullscreenScale

  useEffect(() => {
    const container = mapContainerRef.current
    if (!showFullscreenScale || !container) return
    const measure = () => {
      const map = container.getBoundingClientRect()
      const topLeft = topLeftRef.current?.getBoundingClientRect()
      const topRight = topRightRef.current?.getBoundingClientRect()
      const bottom = bottomRef.current?.getBoundingClientRect()
      setScaleInsets({
        horizontal: {
          insetStart: (topLeft ? topLeft.right - map.left : 0) + SCALE_CLEARANCE,
          insetEnd: Math.max(
            (topRight ? map.right - topRight.left : 0) + SCALE_CLEARANCE,
            // the column of land panels
            fillsWindow ? sideWidth + CARD_WIDTH + 2 * SCALE_CLEARANCE : 0
          ),
        },
        vertical: {
          insetStart: (topLeft ? topLeft.bottom - map.top : 0) + SCALE_CLEARANCE,
          insetEnd: (bottom ? map.bottom - bottom.top : 0) + SCALE_CLEARANCE,
        },
      })
    }
    // Also fires when the controls block changes height (it wraps on narrow
    // maps) and when the map is resized
    const observer = new ResizeObserver(measure)
    for (const el of [
      container,
      topLeftRef.current,
      topRightRef.current,
      bottomRef.current,
    ])
      if (el) observer.observe(el)
    measure()
    return () => observer.disconnect()
  }, [showFullscreenScale, fillsWindow, sideWidth])

  const axisBounds = getAxisBounds(viewState, size)

  const reportViewport = useEffectEvent(() => {
    if (size.width && size.height)
      onViewportChange?.(new WebMercatorViewport({ ...viewState, ...size }))
  })
  useEffect(() => reportViewport(), [viewState, size])

  // ── 2D / 3D ───────────────────────────────────────────────────────────────
  const is3D = (viewState.pitch ?? 0) > 2 || Math.abs(viewState.bearing ?? 0) > 1
  const toggle3D = () => {
    onOrbitEnd?.()
    setViewState((vs) => ({
      ...vs,
      pitch: is3D ? 0 : DEFAULT_3D_PITCH,
      bearing: 0,
      transitionDuration: 600,
      transitionInterpolator: new FlyToInterpolator(),
    }))
  }

  // ── panels on the land ────────────────────────────────────────────────────
  const [wantsLandPanels, toggleLandPanels] = useLandPanelsChoice()
  const hasLandPanels = Boolean(landPanels?.length)

  // Where the chips go. A card opened from one stays above what is docked at
  // the map's bottom (`bottomHeight`)
  const [chipSlot, setChipSlot] = useState<HTMLElement | null>(null)

  // ── layers ────────────────────────────────────────────────────────────────
  const floorValues = heldFloorField?.values
  const floorValuesNext = heldFloorField?.valuesNext
  const floorGrid = heldFloorField?.grid
  const floorScale = heldFloorField?.scale
  const floorBlend = heldFloorField?.blend
  const floorContour = heldFloorField?.contour
  const floorNoValue = heldFloorField?.noValue
  const floorWithin = heldFloorField?.within
  const floorDepth = heldFloorField?.depth ?? 0
  const floorField = useMemo(
    (): FieldSpec | null =>
      floorGrid && floorScale
        ? {
            grid: floorGrid,
            scale: floorScale,
            values: floorValues?.array ?? null,
            valuesNext: floorValuesNext?.array ?? null,
            blend: floorBlend,
            contour: floorContour,
            noValue: floorNoValue,
            within: floorWithin?.array,
          }
        : null,
    [
      floorGrid,
      floorScale,
      floorValues,
      floorValuesNext,
      floorBlend,
      floorContour,
      floorNoValue,
      floorWithin,
    ]
  )
  // On the floor's relief, unless it is a sheet above it
  const paintedField = floorDepth > 0 ? null : floorField
  // How tall the land and the sea floor are drawn at this zoom
  const relief = reliefForZoom(viewState.zoom)
  const terrain = useTerrainMode()
  const terrainMode = terrain.status
  // The sea floor: only where the tile set has it, the page wants it and
  // the reader has not switched it off
  const hasSeaFloor = bathymetry !== "off" && terrain.manifest?.bathymetry === true
  const [wantsSeaFloor, toggleSeaFloor] = useSeaFloorChoice()
  const seaFloorTint =
    bathymetry !== "off" && hasSeaFloor && wantsSeaFloor
      ? WATER_TINT[bathymetry]
      : null
  const colors = basemapColors(isDark)
  const lighting = isDark ? LIGHTING.dark : LIGHTING.light

  // True once the water polygons for the first view have loaded. Until
  // then the map is drawn as it was before there were masks: the sea as a
  // draped fill, the data unclipped.
  const [hasWaterMasks, setHasWaterMasks] = useState(false)
  // Made once: a new mask layer instance makes deck.gl render the mask again
  const [masks] = useState(() => {
    const loaded = { count: 0 }
    const onReady = () => {
      loaded.count += 1
      if (loaded.count === 2) setHasWaterMasks(true)
    }
    return [
      waterMaskLayer(SEA_MASK_ID, "sea", onReady),
      waterMaskLayer(WATER_MASK_ID, "all", onReady),
    ]
  })

  // The sea: one flat surface under the terrain, seen wherever the terrain
  // is cut away. In the colour the draped, lit water fill had.
  const waterColor = useMemo(
    () =>
      colors.water.slice(0, 3).map((c) => Math.round(c * lighting.flat)) as [
        number,
        number,
        number,
      ],
    [colors, lighting]
  )
  const hasFloor = seaFloorTint !== null
  const waterSurface = useMemo(
    () =>
      new SolidPolygonLayer<number[][]>({
        id: "water-surface",
        data: hasFloor
          ? waterRectangle(WATER_BACKDROP_Z * depthScale)
          : WATER_SURFACE,
        getPolygon: (ring) => ring as never,
        getFillColor: waterColor,
        pickable: false,
      }),
    [waterColor, hasFloor, depthScale]
  )

  // The sea floor, between that surface and the land (see bathymetry.ts)
  const seaFloorLayer = useMemo(
    () =>
      seaFloorTint &&
      new TerrainTilesLayer({
        id: "sea-floor",
        elevationData: ELEVATION_SOURCE.url,
        mode: terrainMode,
        // all of the tile set, not just where the camera may be centred:
        // near the edges the view reaches past MAX_BOUNDS
        extent: BASEMAP_TILES.bounds,
        material: TERRAIN_MATERIAL,
        floorField: paintedField,
        relief: relief * depthScale,
        seaFloor: {
          floorColor: isDark ? SEA_FLOOR_COLOR.dark : SEA_FLOOR_COLOR.light,
          waterColor: waterColor.map((c) =>
            Math.round(c * DEEP_WATER_SHADE[isDark ? "dark" : "light"])
          ) as [number, number, number],
          tint: seaFloorTint,
        },
        pickable: false,
      }),
    [
      seaFloorTint,
      terrainMode,
      isDark,
      waterColor,
      paintedField,
      relief,
      depthScale,
    ]
  )

  // See needsSharperCover in terrain.ts
  const detailZoom = Math.ceil(viewState.zoom + 0.5)
  // As text: a page may write the colour anew at every render
  const coastColor = (coastline?.color ?? colors.coastline).join()
  const coastWidth = coastline?.width
  const terrainLayer = useMemo(
    () =>
      new TerrainTilesLayer({
        id: "terrain",
        elevationData: ELEVATION_SOURCE.url,
        mode: terrainMode,
        // all of the tile set, not just where the camera may be centred:
        // near the edges the view reaches past MAX_BOUNDS
        extent: BASEMAP_TILES.bounds,
        // Draw the mesh in the land colour; the vector basemap is draped on it
        operation: "terrain+draw",
        color: colors.background.slice(0, 3) as [number, number, number],
        coastColor: coastColor.split(",").map(Number) as RGBA,
        ...(coastWidth && { coastWidth }),
        material: TERRAIN_MATERIAL,
        seaMaskId: SEA_MASK_ID,
        detailZoom,
        relief,
        // Must be pickable: deck.gl's draped-layer picking cover otherwise
        // yields "Picked non-existent layer" errors on every hover.
        pickable: true,
      }),
    [colors, coastColor, coastWidth, terrainMode, detailZoom, relief]
  )

  const zoomBucket = viewState.zoom >= 10
  const basemap = useMemo(
    () => basemapLayers(isDark, zoomBucket ? 10 : 0, hasWaterMasks),
    [isDark, zoomBucket, hasWaterMasks]
  )

  const effects = useMemo(() => [makeLighting(lighting)], [lighting])

  // Place names: above the data and the coast, under the page's own
  // furniture (reticule, outlines)
  const [wantsPlaceNames, togglePlaceNames] = usePlaceNamesChoice()
  const labels = usePlaceLabels(
    placeLabels && wantsPlaceNames,
    viewState.zoom,
    viewState.pitch
  )
  // Built again only when the camera or the theme changes: while drifters
  // play on a still map deck.gl is handed the same layers, and skips them
  const labelZoom = effectiveZoom(viewState.zoom, viewState.pitch)
  const { bearing, pitch } = viewState
  const placeLayers = useMemo(
    () =>
      placeLabelLayers({
        ...labels,
        isDark,
        // the zoom the selection was made for, so a rank fades in as it
        // is chosen
        zoom: labelZoom,
        bearing,
        pitch,
      }),
    [labels, isDark, labelZoom, bearing, pitch]
  )

  const context = { isDark, viewState }
  // The floor's field, flat: all of it when there is no floor to draw it
  // on. With a floor it goes under it, and shows only where a floor tile is
  // missing or still loading; nothing is written to the depth buffer, so
  // the floor and the land simply paint over it.
  // A field of one depth instead lies over the floor, level at that depth:
  // the depth buffer hides it where the floor, or the land, is higher.
  const isSheet = floorDepth > 0 && !!seaFloorLayer
  const flatFloorField =
    floorField &&
    fieldLayer({
      ...floorField,
      id: "floor-field-flat",
      opacity: 0.92,
      z: isSheet ? depthZ(floorDepth, viewState.zoom) : 0,
      parameters: seaFloorLayer && !isSheet
        ? { depthWriteEnabled: false, depthCompare: "always" }
        : SEA_LEVEL_OVERLAY,
    } as never)
  const allLayers = stackLayers({
    masks,
    base: [
      waterSurface,
      ...(seaFloorLayer && flatFloorField && !isSheet ? [flatFloorField] : []),
      ...(seaFloorLayer ? [seaFloorLayer] : []),
      ...(flatFloorField && isSheet ? [flatFloorField] : []),
      terrainLayer,
      ...basemap,
    ],
    data: [
      ...(!seaFloorLayer && flatFloorField ? [flatFloorField] : []),
      ...(layers?.(context) ?? []),
    ],
    overlay: [...placeLayers, ...(overlayLayers?.(context) ?? [])],
    waterMaskId: hasWaterMasks ? WATER_MASK_ID : null,
  })

  // ── hover ─────────────────────────────────────────────────────────────────
  const deckRef = useRef<DeckGLRef>(null)
  /** Where the pointer rests on the map; null when it is not over it */
  const pointer = useRef<{ x: number; y: number } | null>(null)
  const isInteracting = useRef(false)
  const refreshTimer = useRef<number | undefined>(undefined)

  const handleHover = (info: PickingInfo) => {
    pointer.current = info.x >= 0 ? { x: info.x, y: info.y } : null
    onHover?.(info)
  }

  const refreshHover = useEffectEvent(() => {
    refreshTimer.current = undefined
    const at = pointer.current
    if (!at || isInteracting.current) return
    const info = deckRef.current?.pickObject({ ...at, radius: PICKING_RADIUS })
    if (info) onHoverRefresh?.(info)
  })
  useEffect(() => {
    // Trailing throttle: the last change is always picked up
    if (pointer.current && refreshTimer.current === undefined)
      refreshTimer.current = window.setTimeout(refreshHover, HOVER_REFRESH_MS)
  }, [hoverRefreshKey])
  useEffect(() => () => window.clearTimeout(refreshTimer.current), [])

  const handleInteractionStateChange = (state: {
    isDragging?: boolean
    isPanning?: boolean
    isRotating?: boolean
    isZooming?: boolean
  }) => {
    const interacting = Boolean(
      state.isDragging ||
        state.isPanning ||
        state.isRotating ||
        state.isZooming
    )
    isInteracting.current = interacting
    if (interacting) onOrbitEnd?.()
    onInteractingChange?.(interacting)
  }

  return (
    <div
      className={
        fillsWindow
          ? "relative h-full w-full"
          : `md:h-inherit relative flex-1 ${showScale ? "md:pl-5" : ""} ${heightClassName}`
      }
    >
      {/* Scales sit outside the map normally and are drawn inside it, between
          the controls, in fullscreen */}
      {showScale && !isFullscreen && !fillsWindow && (
        <MapScale isHorizontal bounds={axisBounds} />
      )}

      <div
        ref={mapContainerRef}
        id="map"
        data-testid="deck-map"
        onPointerLeave={(e) => {
          // A touch pointer "leaves" whenever the finger lifts, which is not
          // leaving the map: what a tap placed stays until the next tap
          if (e.pointerType === "touch") return
          pointer.current = null
          onPointerLeave?.()
        }}
        onPointerDownCapture={(e) => {
          pointerType.current = e.pointerType
        }}
        // Zoomed in, a finger moves the map; until then it scrolls the page
        style={
          zoomedIn && look === "own" ? { touchAction: "none" } : undefined
        }
        className={`not-prose relative z-10 h-full w-full overflow-hidden ${fillsWindow ? "" : heightClassName} ${
          isDark
            ? "bg-gradient-to-b from-[#0b0f17] to-[#1b1f27]"
            : "bg-gradient-to-b from-[#bcd3e6] to-[#e8eef3]"
        }`}
      >
        <DeckGL
          ref={deckRef}
          views={MAP_VIEW}
          viewState={viewState}
          onViewStateChange={({ viewState: next, interactionState }) => {
            if (home) {
              // deck.gl also calls this by itself when the map's size
              // changes: that is not the reader moving it
              if (!Object.values(interactionState).some(Boolean)) return
              const view = next as MapViewState
              const held = holdView(view, home, size)
              // One finger on a map not yet zoomed scrolls the page, not it
              if (
                look === "opening" &&
                pointerType.current === "touch" &&
                Math.abs(held.zoom - viewState.zoom) < AT_HOME
              )
                return
              setLook(lookOf(held))
              setViewState({ ...view, ...held, pitch: 0, bearing: 0 })
              return
            }
            const clamped = clampViewState(next as MapViewState)
            setViewState(clamped)
            onViewStateChange?.(clamped)
          }}
          onInteractionStateChange={handleInteractionStateChange}
          controller={
            (!fixedBounds || zoomable) && {
              dragRotate: !fixedBounds,
              touchRotate: !fixedBounds,
              doubleClickZoom: true,
              inertia: 300,
            }
          }
          touchAction={
            fixedBounds
              ? "pan-x pan-y"
              : isInArticle && !isFullscreen
                ? "pan-y"
                : "none"
          }
          effects={effects}
          layers={allLayers}
          onHover={handleHover}
          onClick={onClick}
          // The one place the map's cursor is decided, for every page
          getCursor={({ isDragging }) =>
            isDragging && (!fixedBounds || zoomedIn)
              ? "grabbing"
              : hoverTarget === "clickable"
                ? "pointer"
                : fixedBounds && !zoomedIn
                  ? "default"
                  : "grab"
          }
          pickingRadius={PICKING_RADIUS}
        />

        {fixedBounds && zoomable && (
          <div className="absolute top-2 left-2 z-20 flex flex-col gap-1">
            <MapButton
              className="h-8 w-8"
              title="Zoom in (or Ctrl/⌘ + scroll)"
              aria-label="Zoom in"
              disabled={viewState.zoom >= (viewState.maxZoom ?? 0) - AT_HOME}
              onClick={() => zoomBy(1)}
            >
              <LuPlus />
            </MapButton>
            <MapButton
              className="h-8 w-8"
              title="Zoom out"
              aria-label="Zoom out"
              disabled={!zoomedIn}
              onClick={() => zoomBy(-1)}
            >
              <LuMinus />
            </MapButton>
          </div>
        )}

        {/* top-left: fullscreen + 2D/3D */}
        {!fixedBounds && (
        <div
          ref={topLeftRef}
          data-land-avoid
          className="absolute top-2.5 left-2.5 z-20 flex flex-col gap-2"
        >
          <MapButton
            title={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
            onClick={toggleFullscreen}
          >
            {isFullscreen ? <RxExitFullScreen /> : <RxEnterFullScreen />}
          </MapButton>
          <MapButton
            title={is3D ? "Flat 2D view (north up)" : "Tilted 3D view"}
            aria-label={is3D ? "Flat 2D view (north up)" : "Tilted 3D view"}
            onClick={toggle3D}
          >
            {is3D ? (
              // Turns with the map, so it also shows which way is north.
              // (The icon's needle points north-east, hence the -45deg.)
              <LuCompass
                style={{
                  transform: `rotate(${-45 - (viewState.bearing ?? 0)}deg)`,
                }}
              />
            ) : (
              <LuBox />
            )}
          </MapButton>
          {hasSeaFloor && (
            <MapButton
              title={wantsSeaFloor ? "Hide the sea floor" : "Show the sea floor"}
              aria-label="Sea floor"
              aria-pressed={wantsSeaFloor}
              onClick={toggleSeaFloor}
            >
              <LuWaves />
            </MapButton>
          )}
          {placeLabels && (
            <MapButton
              title={wantsPlaceNames ? "Hide place names" : "Show place names"}
              aria-label="Place names"
              aria-pressed={wantsPlaceNames}
              onClick={togglePlaceNames}
            >
              <LuType />
            </MapButton>
          )}
          {hasLandPanels && (
            <MapButton
              title={
                wantsLandPanels
                  ? "Keep the legend and charts off the land"
                  : "Put the legend and charts on the land"
              }
              aria-label="Panels on the land"
              aria-pressed={wantsLandPanels}
              onClick={toggleLandPanels}
            >
              <LuPanelsTopLeft />
            </MapButton>
          )}
          {switches?.map(({ label, title, icon, isOn, onToggle }) => (
            <MapButton
              key={label}
              title={title}
              aria-label={label}
              aria-pressed={isOn}
              onClick={onToggle}
            >
              {icon}
            </MapButton>
          ))}
        </div>
        )}

        {/* top-right: theme toggle (only in fullscreen, like before) */}
        {isFullscreen && (
          <div
            ref={topRightRef}
            data-land-avoid
            className="absolute top-2.5 right-2.5 z-20"
            style={{ marginRight: sideWidth }}
          >
            <ModeToggle variant="map" className="h-11 w-11" />
          </div>
        )}

        {landPanels && hasLandPanels && (
          <LandOverlay
            panels={landPanels}
            viewState={viewState}
            size={size}
            active={wantsLandPanels && size.width >= LAND_PANELS_MIN_WIDTH}
            container={mapContainerRef}
            chips={
              fillsWindow ? { slot: chipSlot, bottom: bottomHeight } : null
            }
          />
        )}

        {typeof overlay === "function"
          ? size.width > 0 &&
            overlay({
              viewport: new WebMercatorViewport({ ...viewState, ...size }),
            })
          : overlay}

        <div
          ref={bottomRef}
          data-land-avoid
          className={cn(
            "absolute right-0 bottom-0 left-0 z-20",
            fillsWindow && "pointer-events-none"
          )}
        >
          <div
            className={cn(fillsWindow && "*:pointer-events-auto")}
            style={{ marginRight: sideWidth }}
          >
          {fillsWindow ? (
            // One row for the chips and the credits, as tall without chips:
            // the land free for panels must not depend on how many are out
            <div className="pointer-events-none! flex min-h-9 items-end justify-between gap-3">
              <div ref={setChipSlot} className="mb-1 ml-2.5 max-w-1/2 shrink-0" />
              <div className="pointer-events-auto min-w-0">
                <Attribution
                  sources={terrain.manifest?.attribution}
                  placeNames={placeLabels}
                  compact={compactAttribution}
                />
              </div>
            </div>
          ) : (
            <Attribution
              sources={terrain.manifest?.attribution}
              placeNames={placeLabels}
              compact={compactAttribution}
            />
          )}
          <div>{controls}</div>
          </div>
          {footer && (
            <div ref={footerRef} className="pointer-events-auto">
              {footer}
            </div>
          )}
        </div>

        {hasSide && (
          <div
            ref={sideRef}
            data-land-avoid
            className="absolute top-0 right-0 z-20 w-2/5 max-w-[42rem] min-w-[21rem]"
            style={{ bottom: hasFooter ? footerHeight : 0 }}
          >
            {sidePanel}
          </div>
        )}

        {showScale && showFullscreenScale && scaleInsets && (
          <>
            <MapScale
              isHorizontal
              bounds={axisBounds}
              fullscreen={{ totalPx: size.width, ...scaleInsets.horizontal }}
            />
            <MapScale
              isHorizontal={false}
              bounds={axisBounds}
              fullscreen={{ totalPx: size.height, ...scaleInsets.vertical }}
            />
          </>
        )}
      </div>

      {showScale && !isFullscreen && !fillsWindow && (
        <MapScale isHorizontal={false} bounds={axisBounds} />
      )}
    </div>
  )
}

/** A square button on the map; one that is switched off is dimmed. */
function MapButton({ className, ...props }: ComponentProps<typeof Button>) {
  return (
    <Button
      variant="map"
      size="icon"
      className={cn(
        "h-11 w-11 cursor-pointer aria-[pressed=false]:opacity-60",
        className
      )}
      {...props}
    />
  )
}

export default DeckMap
