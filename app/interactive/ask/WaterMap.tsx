"use client"

import { useEffect, useState, type ReactNode } from "react"
import type { PickingInfo } from "@deck.gl/core"
import type { MaskExtensionProps } from "@deck.gl/extensions"
import { GeoJsonLayer, PathLayer, SolidPolygonLayer } from "@deck.gl/layers"
import { animate } from "motion"
import { useTheme } from "next-themes"

import { regionAt } from "@/lib/places/regions"
import DeckMap, {
  SEA_MASK_ID,
  type MapFocus,
  type MapSwitch,
} from "@/components/map/deck/deck-map"
import type { LandPanel } from "@/components/map/deck/land/land-overlay"
import { ShoreLineExtension } from "@/components/map/deck/smooth-mask"
import { useReducedMotion } from "@/app/interactive/ocean/_shared/useReducedMotion"

import { boundsRound, pitchFor, type Scene } from "./scenes"
import { riverLayers, sceneLayers } from "./SceneView"
import type { useScene } from "./useScene"
import {
  isDrawnAt,
  plumeAt,
  type OceanWaters,
  type Plume,
  type Water,
  type WaterBorder,
  type WaterShape,
} from "./waters"

/** The cells are about 100 m; one of grace at the shore */
const NEAR_CELLS = 1
type RGB = [number, number, number]
const WATER: Record<"light" | "dark", RGB> = {
  light: [2, 132, 199],
  dark: [125, 211, 252],
}
const PLUME: Record<"light" | "dark", RGB> = {
  light: [4, 120, 87],
  dark: [110, 231, 183],
}
const PICKED: RGB = [245, 158, 11]
const shoreLine = new ShoreLineExtension()
const FLAT = { depthWriteEnabled: false } as const

/** The waters of the whole model, to pick one from, and the river plumes */
export default function WaterMap({
  waters,
  plumes,
  picked,
  onPick,
  controls,
  landPanels,
  switches,
  scene,
  stage,
  sidePanel,
  footer,
  heightClassName,
}: {
  waters: OceanWaters | null
  /** None when they are not shown */
  plumes: Plume[]
  picked: Water | null
  onPick: (water: Water, at: { lng: number; lat: number }) => void
  controls: ReactNode
  landPanels: LandPanel[]
  switches: MapSwitch[]
  /** What an answer says, shown in place of the waters */
  scene: Scene | null
  stage: ReturnType<typeof useScene>
  sidePanel?: ReactNode
  footer?: ReactNode
  heightClassName?: string
}) {
  const [hover, setHover] = useState<{
    water: Water
    plume: Plume | null
    x: number
    y: number
  } | null>(null)
  const theme = useTheme().resolvedTheme === "dark" ? "dark" : "light"

  // The water picked fades in
  const reducedMotion = useReducedMotion()
  const [pickedOpacity, setPickedOpacity] = useState(1)
  useEffect(() => {
    if (!picked || reducedMotion) return
    const fade = animate(0, 1, { duration: 0.5, onUpdate: setPickedOpacity })
    return () => fade.stop()
  }, [picked, reducedMotion])

  const under = ({ coordinate }: PickingInfo) => {
    if (!coordinate || !waters) return null
    const [lng, lat] = coordinate
    const region = regionAt(waters.grid, lng, lat, NEAR_CELLS)
    const water = region && waters.byId.get(region.id)
    return water ? { water, lng, lat } : null
  }

  // The camera goes where the scene is, once for each place: a phrase about
  // the same place only changes what is seen there
  const { area } = stage
  const focus: MapFocus | null =
    scene && area
      ? {
          key: [area.lat, area.lng, area.km].map((x) => x.toFixed(3)).join(),
          bounds: boundsRound(area),
          pitch: pitchFor(area),
        }
      : null
  // Until it is known where that is, the camera stays where it is
  const [lastFocus, setLastFocus] = useState<MapFocus | null>(null)
  if (scene ? focus && focus.key !== lastFocus?.key : lastFocus) {
    setLastFocus(focus)
    // The map moves away under a pointer that is still
    setHover(null)
  }
  // One thing at a time: the waters give way to what is shown in them, but can
  // still be pointed at and picked
  const isPlace = !scene || scene.layer === "place"

  const highlight = (id: string, water: Water, alpha: number, opacity = 1) => [
    new SolidPolygonLayer<WaterShape>({
      id: `water-${id}`,
      data: waters?.shapes.filter((shape) => shape.water === water) ?? [],
      getPolygon: ({ polygon }) => polygon as never,
      getFillColor: [...PICKED, alpha],
      opacity,
      parameters: FLAT,
    }),
    new PathLayer<WaterBorder>({
      id: `water-${id}-border`,
      data:
        waters?.borders.filter(({ between }) => between.includes(water)) ?? [],
      getPath: ({ path }) => path,
      getColor: [...PICKED, 255],
      getWidth: 3,
      widthUnits: "pixels",
      opacity,
      parameters: FLAT,
    }),
    // The rest of its outline: the shape goes on inland, and is seen only up
    // to the shore
    new SolidPolygonLayer<WaterShape, MaskExtensionProps>({
      id: `water-${id}-shore`,
      data: waters?.shapes.filter((shape) => shape.water === water) ?? [],
      getPolygon: ({ polygon }) => polygon as never,
      getFillColor: [...PICKED, 255],
      opacity,
      parameters: FLAT,
      extensions: [shoreLine],
      maskId: SEA_MASK_ID,
      maskByInstance: false,
    }),
  ]

  return (
    <DeckMap
      initialLat={47.95}
      initialLong={-124.3}
      zoom={7.3}
      initialPitch={0}
      showScale={false}
      compactAttribution
      controls={controls}
      landPanels={landPanels}
      switches={switches}
      focus={lastFocus}
      sidePanel={sidePanel}
      footer={footer}
      heightClassName={heightClassName}
      // Under data the basemap's own thin grey line, as on the other maps
      coastline={
        isPlace ? { color: [...WATER[theme], 255], width: 1.5 } : undefined
      }
      overlayLayers={({ isDark }) => (scene ? riverLayers(scene, isDark) : [])}
      hoverTarget={hover ? "clickable" : "none"}
      onHover={(info) => {
        const at = under(info)
        setHover(
          at && {
            water: at.water,
            plume: plumeAt(plumes, at.lng, at.lat),
            x: info.x,
            y: info.y,
          }
        )
      }}
      onPointerLeave={() => setHover(null)}
      onClick={(info) => {
        const at = under(info)
        if (at) onPick(at.water, at)
      }}
      layers={({ viewState, isDark }) => {
        if (!waters) return []
        // In steps, so that a layer is not made again at every frame of a zoom
        const zoom = Math.floor(viewState.zoom * 4) / 4
        return [
          ...(scene ? sceneLayers(scene, stage, isDark) : []),
          new SolidPolygonLayer<WaterShape>({
            id: "waters",
            visible: isPlace,
            data: waters.shapes,
            getPolygon: ({ polygon }) => polygon as never,
            getFillColor: [...WATER[theme], 45],
            updateTriggers: { getFillColor: theme },
            parameters: FLAT,
          }),
          new GeoJsonLayer({
            id: "plumes",
            visible: isPlace,
            data: plumes.map(({ outline }) => ({
              type: "Feature" as const,
              properties: {},
              geometry: outline,
            })),
            getFillColor: [...PLUME[theme], 70],
            getLineColor: [...PLUME[theme], 230],
            getLineWidth: 1.5,
            lineWidthUnits: "pixels",
            updateTriggers: { getFillColor: theme, getLineColor: theme },
            parameters: FLAT,
          }),
          new PathLayer<WaterBorder>({
            id: "water-borders",
            visible: isPlace,
            data: waters.borders,
            getPath: ({ path }) => path,
            getColor: (border) => [
              ...WATER[theme],
              isDrawnAt(border, zoom) ? 210 : 0,
            ],
            getWidth: 1.25,
            widthUnits: "pixels",
            jointRounded: true,
            updateTriggers: { getColor: [theme, zoom] },
            parameters: FLAT,
          }),
          // Over the borders, which would hide theirs
          ...(hover && !(isPlace && hover.water === picked)
            ? highlight("hover", hover.water, isPlace ? 70 : 0)
            : []),
          ...(picked && isPlace
            ? highlight(
                "picked",
                picked,
                130,
                reducedMotion ? 1 : pickedOpacity
              )
            : []),
        ]
      }}
      overlay={
        hover && (
          <span
            aria-hidden
            className="map-surface pointer-events-none absolute top-0 left-0 z-[5] rounded border px-1.5 py-0.5 text-center text-xs font-medium whitespace-nowrap"
            style={{
              transform: `translate(${hover.x}px, ${hover.y}px) translate(-50%, calc(-100% - 12px))`,
            }}
          >
            {hover.water.name}
            {hover.plume && (
              <span className="block font-normal">
                Fresh patch, probably from the {hover.plume.river}
              </span>
            )}
          </span>
        )
      }
    />
  )
}
