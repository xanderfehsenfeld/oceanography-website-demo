"use client"

import {
  ReactNode,
  useCallback,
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
  MapView,
  MapViewState,
  PickingInfo,
  Viewport,
  WebMercatorViewport,
} from "@deck.gl/core"
import DeckGL from "@deck.gl/react"
import { useTheme } from "next-themes"
import { LuBox, LuCompass } from "react-icons/lu"
import {
  RxEnterFullScreen,
  RxExitFullScreen,
  RxMoon,
  RxSun,
} from "react-icons/rx"

import { Button } from "@/components/ui/button"

import { Attribution } from "../attribution"
import MapScale, { MapBounds } from "../map-scale"
import { basemapColors, basemapLayers } from "./basemap"
import {
  ELEVATION_DECODER,
  ELEVATION_SOURCE,
  RecolorableTerrainLayer,
  terrainFetch,
} from "./terrain"

export const MAX_BOUNDS = {
  north: 51.67131229155612,
  south: 44.320112128003764,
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

const MAP_VIEW = new MapView({ id: "map", repeat: false })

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
  shininess: 0,
  specularColor: [0, 0, 0] as [number, number, number],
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
  /** Initial camera pitch in degrees (0 = straight down). */
  initialPitch?: number
  /** Layers drawn on top of the terrain. */
  layers?: (context: DeckMapRenderContext) => LayersList
  onHover?: (info: PickingInfo) => void
  onClick?: (info: PickingInfo) => void
  /**
   * Cursor when not dragging. Note deck's `isHovering` is always true over
   * the (pickable) terrain, so decide from your own hover state instead.
   */
  cursor?: string
  /** Called when the user starts/stops dragging, zooming or rotating. */
  onInteractingChange?: (isInteracting: boolean) => void
  onPointerLeave?: () => void
  onViewStateChange?: (viewState: MapViewState) => void
  /** Called with the current viewport after every move or resize. */
  onViewportChange?: (viewport: WebMercatorViewport) => void
  /**
   * Draw the latitude/longitude scales over the map in fullscreen. Turn off
   * for maps with their own overlays along the edges (e.g. a colour bar).
   */
  fullscreenScale?: boolean
  /** Panel docked to the bottom of the map (time slider, etc). */
  controls?: ReactNode
  /**
   * Absolutely positioned overlays inside the map (tooltips, popups). Pass a
   * function to position things using the current viewport.
   */
  overlay?: ReactNode | ((context: { viewport: Viewport }) => ReactNode)
}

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
  initialPitch = DEFAULT_3D_PITCH,
  layers,
  onHover,
  onClick,
  cursor = "grab",
  onInteractingChange,
  onPointerLeave,
  onViewStateChange,
  onViewportChange,
  fullscreenScale = true,
  controls,
  overlay,
}: DeckMapProps) {
  const { resolvedTheme, setTheme } = useTheme()
  const isDark = resolvedTheme === "dark"

  const [viewState, setViewState] = useState<MapViewState>({
    latitude: initialLat,
    longitude: initialLong,
    zoom: toDeckZoom(zoom),
    pitch: initialPitch,
    bearing: 0,
    minZoom: MIN_ZOOM,
    maxZoom: MAX_ZOOM,
    maxPitch: MAX_PITCH,
  })

  // ── fullscreen ────────────────────────────────────────────────────────────
  const mapContainerRef = useRef<HTMLDivElement>(null)
  const [mapContainer, setMapContainer] = useState<HTMLDivElement | null>(null)
  const [isFullscreen, setIsFullscreen] = useState(false)

  useEffect(() => {
    const onChange = () =>
      setIsFullscreen(document.fullscreenElement === mapContainerRef.current)
    document.addEventListener("fullscreenchange", onChange)
    return () => document.removeEventListener("fullscreenchange", onChange)
  }, [])

  const toggleFullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen()
    else mapContainerRef.current?.requestFullscreen()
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

  const axisBounds = useMemo(
    () => getAxisBounds(viewState, size),
    [viewState, size]
  )

  const reportViewport = useEffectEvent(() => {
    if (size.width && size.height)
      onViewportChange?.(new WebMercatorViewport({ ...viewState, ...size }))
  })
  useEffect(() => reportViewport(), [viewState, size])

  // ── 2D / 3D ───────────────────────────────────────────────────────────────
  const is3D = (viewState.pitch ?? 0) > 2 || Math.abs(viewState.bearing ?? 0) > 1
  const toggle3D = () => {
    setViewState((vs) => ({
      ...vs,
      pitch: is3D ? 0 : DEFAULT_3D_PITCH,
      bearing: 0,
      transitionDuration: 600,
      transitionInterpolator: new FlyToInterpolator(),
    }))
  }

  // ── layers ────────────────────────────────────────────────────────────────
  const terrainLayer = useMemo(
    () =>
      new RecolorableTerrainLayer({
        id: "terrain",
        minZoom: 0,
        maxZoom: ELEVATION_SOURCE.maxZoom,
        extent: [
          MAX_BOUNDS.west,
          MAX_BOUNDS.south,
          MAX_BOUNDS.east,
          MAX_BOUNDS.north,
        ],
        strategy: "no-overlap",
        elevationDecoder: ELEVATION_DECODER,
        elevationData: ELEVATION_SOURCE.url,
        meshMaxError: 3,
        fetch: terrainFetch as never,
        // Draw the mesh in the land colour; the vector basemap is draped on it
        operation: "terrain+draw",
        color: basemapColors(isDark).background.slice(0, 3) as [
          number,
          number,
          number,
        ],
        material: TERRAIN_MATERIAL,
        // Must be pickable: deck.gl's draped-layer picking cover otherwise
        // yields "Picked non-existent layer" errors on every hover.
        pickable: true,
      }),
    [isDark]
  )

  const zoomBucket = viewState.zoom >= 10
  const basemap = useMemo(
    () => basemapLayers(isDark, zoomBucket ? 10 : 0),
    [isDark, zoomBucket]
  )

  const effects = useMemo(
    () => [makeLighting(isDark ? LIGHTING.dark : LIGHTING.light)],
    [isDark]
  )

  const extraLayers = layers?.({ isDark, viewState }) ?? []

  const handleInteractionStateChange = useCallback(
    (state: {
      isDragging?: boolean
      isPanning?: boolean
      isRotating?: boolean
      isZooming?: boolean
    }) => {
      onInteractingChange?.(
        Boolean(
          state.isDragging ||
            state.isPanning ||
            state.isRotating ||
            state.isZooming
        )
      )
    },
    [onInteractingChange]
  )

  return (
    <div className="md:h-inherit relative max-h-[80vh] min-h-[80vh] flex-1 md:pl-5">
      {/* Scales sit outside the map normally and overlay it in fullscreen */}
      {!isFullscreen && <MapScale isHorizontal bounds={axisBounds} />}

      <div
        ref={(el) => {
          mapContainerRef.current = el
          setMapContainer(el)
        }}
        id="map"
        data-testid="deck-map"
        onPointerLeave={onPointerLeave}
        className={`not-prose relative z-10 h-full min-h-[80vh] w-full overflow-hidden ${
          isDark
            ? "bg-gradient-to-b from-[#0b0f17] to-[#1b1f27]"
            : "bg-gradient-to-b from-[#bcd3e6] to-[#e8eef3]"
        }`}
      >
        <DeckGL
          views={MAP_VIEW}
          viewState={viewState}
          onViewStateChange={({ viewState: next }) => {
            const clamped = clampViewState(next as MapViewState)
            setViewState(clamped)
            onViewStateChange?.(clamped)
          }}
          onInteractionStateChange={handleInteractionStateChange}
          controller={{
            dragRotate: true,
            touchRotate: true,
            doubleClickZoom: true,
            inertia: 300,
          }}
          effects={effects}
          layers={[terrainLayer, ...basemap, ...extraLayers]}
          onHover={onHover}
          onClick={onClick}
          getCursor={({ isDragging }) => (isDragging ? "grabbing" : cursor)}
          pickingRadius={2}
        />

        {/* top-left: fullscreen + 2D/3D */}
        <div className="absolute top-2.5 left-2.5 z-20 flex flex-col gap-2">
          <Button
            variant="default"
            size="icon"
            title={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
            className="h-11 w-11 cursor-pointer"
            onClick={toggleFullscreen}
          >
            {isFullscreen ? (
              <RxExitFullScreen className="h-[1.1rem] w-[1.1rem]" />
            ) : (
              <RxEnterFullScreen className="h-[1.1rem] w-[1.1rem]" />
            )}
          </Button>
          <Button
            variant="default"
            size="icon"
            title={is3D ? "Flat 2D view (north up)" : "Tilted 3D view"}
            aria-label={is3D ? "Flat 2D view (north up)" : "Tilted 3D view"}
            className="h-11 w-11 cursor-pointer"
            onClick={toggle3D}
          >
            {is3D ? (
              // Turns with the map, so it also shows which way is north.
              // (The icon's needle points north-east, hence the -45deg.)
              <LuCompass
                className="h-[1.1rem] w-[1.1rem]"
                style={{
                  transform: `rotate(${-45 - (viewState.bearing ?? 0)}deg)`,
                }}
              />
            ) : (
              <LuBox className="h-[1.1rem] w-[1.1rem]" />
            )}
          </Button>
        </div>

        {/* top-right: theme toggle (only in fullscreen, like before) */}
        {isFullscreen && (
          <div className="absolute top-2.5 right-2.5 z-20">
            <Button
              variant="default"
              size="icon"
              onClick={() => setTheme(isDark ? "light" : "dark")}
              className="h-11 w-11 cursor-pointer"
            >
              <RxSun className="h-[1.1rem] w-[1.1rem] scale-100 rotate-0 transition-all dark:scale-0 dark:-rotate-90" />
              <RxMoon className="absolute h-[1.1rem] w-[1.1rem] scale-0 rotate-90 transition-all dark:scale-100 dark:rotate-0" />
              <span className="sr-only">Toggle theme</span>
            </Button>
          </div>
        )}

        {typeof overlay === "function"
          ? size.width > 0 &&
            overlay({
              viewport: new WebMercatorViewport({ ...viewState, ...size }),
            })
          : overlay}

        <div className="absolute right-0 bottom-0 left-0 z-20">
          <Attribution />
          {controls}
        </div>

        {isFullscreen && fullscreenScale && mapContainer && (
          <>
            <MapScale
              isHorizontal
              bounds={axisBounds}
              isFullscreen
              container={mapContainer}
            />
            <MapScale
              isHorizontal={false}
              bounds={axisBounds}
              isFullscreen
              container={mapContainer}
            />
          </>
        )}
      </div>

      {!isFullscreen && (
        <MapScale isHorizontal={false} bounds={axisBounds} />
      )}
    </div>
  )
}

export default DeckMap
