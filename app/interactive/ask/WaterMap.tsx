"use client"

import {
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import type { PickingInfo, Viewport } from "@deck.gl/core"
import type { MaskExtensionProps } from "@deck.gl/extensions"
import { GeoJsonLayer, PathLayer, SolidPolygonLayer } from "@deck.gl/layers"
import { animate } from "motion"
import { useTheme } from "next-themes"

import { bearingFacing } from "@/lib/ocean/draw-section"
import { locateCell } from "@/lib/ocean/grid"
import { cellSize } from "@/lib/ocean/grid-lines"
import { hold } from "@/lib/ocean/held"
import { regionAt } from "@/lib/places/regions"
import { wordedMeasure } from "@/lib/units"
import { curtainLayer, depthScaleOf } from "@/components/map/deck/curtain-layer"
import DeckMap, {
  DEFAULT_3D_PITCH,
  SEA_MASK_ID,
  type MapFocus,
  type MapSwitch,
} from "@/components/map/deck/deck-map"
import {
  placeUnder,
  raisedBy,
  raisedViewport,
} from "@/components/map/deck/height-layer"
import type { LandPanel } from "@/components/map/deck/land/land-overlay"
import { useWideWindow } from "@/components/map/deck/land/map-frame"
import { pathwaysOriginAt } from "@/components/map/deck/pathways-map"
import SectionOverlay, {
  sectionUnder,
} from "@/components/map/deck/section-overlay"
import { ShimmerLayer } from "@/components/map/deck/shimmer-layer"
import { ShoreLineExtension } from "@/components/map/deck/smooth-mask"
import { depthZ } from "@/components/map/deck/terrain"
import {
  useSeaFloorChoice,
  useSeaFloorShown,
} from "@/components/map/deck/use-terrain-mode"
import { useUnitSystem } from "@/components/settings/unit-system"
import { useReducedMotion } from "@/app/interactive/ocean/_shared/useReducedMotion"

import BuoyMarkers from "./BuoyMarkers"
import type { Buoy } from "./buoys"
import { Tag } from "./MapTag"
import type { Place } from "./places"
import {
  boundsRound,
  INLAND_REGION,
  isInView,
  pitchFor,
  plainName,
  viewRound,
  WHOLE_REGION,
  type Circle,
  type River,
  type Scene,
} from "./scenes"
import {
  levelNow,
  LIT,
  modelGridLayers,
  riverLayers,
  roughDepth,
  sampleLayers,
  sceneLayers,
} from "./SceneView"
import { depthAt, placeOnFloor } from "./seaFloor"
import type { Spot } from "./useExplore"
import type { useScene } from "./useScene"
import {
  isDrawnAt,
  plumeAt,
  raiseOutline,
  type OceanWaters,
  type Outline,
  type Plume,
  type Water,
  type WaterBorder,
  type WaterShape,
} from "./waters"

/** No deeper than this in the model, m */
const DEEPEST_M = 4000
/**
 * The model's waters, a little inside their edges at sea: from the open ocean
 * to the east of Puget Sound. The map opens on them, and on nothing beyond.
 */
const MODEL_WATERS = { west: -127.2, south: 44.3, east: -122.1, north: 50.9 }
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
/** Light that sweeps over the water while an answer is worked out */
const SHIMMER: Record<"light" | "dark", [...RGB, number]> = {
  light: [255, 255, 255, 170],
  dark: [186, 230, 253, 95],
}
const shoreLine = new ShoreLineExtension()
/** The pointer must move this far for other drifters, screen pixels */
const LOOK_AGAIN_PX = 4
const FLAT = { depthWriteEnabled: false } as const
/** On the raised sea, not half in it */
const ON_TOP = { ...FLAT, depthCompare: "always" } as const

/** What is drawn of some waters: with all of a group, no lines within it */
const drawnOf = (waters: OceanWaters | null, ids: readonly string[]) => {
  const wanted = new Set(ids)
  return {
    shapes: waters?.shapes.filter(({ water }) => wanted.has(water.id)) ?? [],
    borders:
      waters?.borders.filter(
        ({ between: [a, b] }) => wanted.has(a.id) !== wanted.has(b.id)
      ) ?? [],
  }
}

/** deck.gl's. Closer than this the basemap has no more to show */
const SAMPLE_ZOOM = 13.5

/** Low, as a cross-section stands upright */
const SECTION_PITCH = 58

/** How much of the water round a buoy is seen when the camera goes to it, km */
const BUOY_KM = 45
const BUOY_FOCUS = "buoy-"

/** What a scene is about, to tell whether the next is about somewhere else */
const placeOf = ({ key, waters, paths, sample, line }: Scene) =>
  // Single drifters and samples are looked at by themselves
  paths || sample ? key : line ? JSON.stringify(line) : waters.join()

/** "/ask" leads to the page with this in its address (app/ask/route.ts) */
const FULLSCREEN = "fullscreen"
const isLinkToFullscreen = () =>
  new URLSearchParams(window.location.search).has(FULLSCREEN)

/** Once it is left, loading the page again does not bring it back */
const forgetFullscreen = () => {
  if (!isLinkToFullscreen()) return
  const url = new URL(window.location.href)
  url.searchParams.delete(FULLSCREEN)
  window.history.replaceState(window.history.state, "", url)
}

/** The waters of the whole model, to pick one from, and the river plumes */
export default function WaterMap({
  waters,
  plumes,
  picked,
  onPick,
  pointed,
  controls,
  landPanels,
  switches,
  scene,
  isPointedAt = false,
  isPeek,
  isArriving,
  isLoading = false,
  staysPut,
  stage,
  onLook,
  sidePanel,
  footer,
  heightClassName,
  onFullscreenChange,
}: {
  waters: OceanWaters | null
  /** None when they are not shown */
  plumes: Plume[]
  picked: Water | null
  onPick: (
    water: Water,
    at: { lng: number; lat: number; depth: number | null }
  ) => void
  /** Named in an answer, and pointed at there */
  pointed: Place | null
  controls: ReactNode
  landPanels: LandPanel[]
  switches: MapSwitch[]
  /** What an answer says, shown in place of the waters */
  scene: Scene | null
  /** Shown only while it is pointed at in an answer: nothing of it may stay */
  isPointedAt?: boolean
  /** The camera does not go there: it is only pointed at, or picked here */
  isPeek: boolean
  /** It came with an answer: the camera stays if it can be seen from there */
  isArriving: boolean
  /** An answer is on its way: all the water shimmers */
  isLoading?: boolean
  /** Closing what is shown leaves the camera where it is */
  staysPut: boolean
  stage: ReturnType<typeof useScene>
  /** Where the pointer is, when there are drifters to look for; null once it
   * has left */
  onLook?: (spot: Spot | null) => void
  sidePanel?: ReactNode
  footer?: ReactNode
  heightClassName?: string
  onFullscreenChange?: (isFullscreen: boolean) => void
}) {
  const [hover, setHover] = useState<{
    water: Water
    plume: Plume | null
    /** How deep it is, m, while the map is about what is below the surface */
    depth: number | null
    /** Of the model's cell there, m, while the map shows its grid */
    cell: [width: number, height: number] | null
    x: number
    y: number
  } | null>(null)
  // The map is only ever made in a browser, so there is an address to read
  const [startsFullscreen] = useState(isLinkToFullscreen)
  const system = useUnitSystem()
  const theme = useTheme().resolvedTheme === "dark" ? "dark" : "light"

  // The water picked fades in
  const reducedMotion = useReducedMotion()
  const [pickedOpacity, setPickedOpacity] = useState(1)
  useEffect(() => {
    if (!picked || reducedMotion) return
    const fade = animate(0, 1, { duration: 0.5, onUpdate: setPickedOpacity })
    return () => fade.stop()
  }, [picked, reducedMotion])

  // The raised sea hides what is behind it: things are placed on it, and the
  // pointer is on whatever of it is in front
  const { map: field, heights } = stage
  const raisedAt = (viewport: Pick<Viewport, "zoom">) =>
    field && heights
      ? raisedBy(
          {
            ...field,
            ...heights,
            values: field.values.array,
            valuesNext: field.valuesNext.array,
            within: field.within?.array,
          },
          viewport.zoom
        )
      : null

  // What lies below the surface is drawn there, if the map has a floor and it
  // is not switched off: then that is where the pointer is, and things are
  const { depth: level, seaFloor } = stage
  const hasFloor = useSeaFloorShown()
  const isBelow = level !== null && hasFloor
  /** The grid is cut open along its edge, down to the floor */
  const isCut = scene?.layer === "grid" && scene.waters.length > 0
  const cut = stage.section ?? null
  const drawnCut = cut?.drawn?.array ?? null
  const depthScale = drawnCut ? depthScaleOf(drawnCut) : 1
  const needsFloor = level !== null || isCut || cut !== null

  // An answer about what is below the surface switches the floor on: without
  // it that would lie on the surface. It can be switched off again, and is once
  // a phrase that was only pointed at is let go
  const [wantsFloor, toggleFloor] = useSeaFloorChoice()
  const pickedScene = useRef<string | null>(null)
  const isFloorLent = useRef(false)
  // The grid can be cut open later, by a click
  const floorKey = scene && `${scene.key} ${needsFloor}`
  const showFloor = useEffectEvent(() => {
    // Not again for the one that is gone back to
    const isNew = isPointedAt || pickedScene.current !== floorKey
    if (!isPointedAt) pickedScene.current = floorKey
    if (needsFloor && isNew) {
      if (!wantsFloor) {
        toggleFloor()
        isFloorLent.current = isPointedAt
      } else if (!isPointedAt) isFloorLent.current = false
    } else if (isFloorLent.current) {
      isFloorLent.current = false
      if (wantsFloor) toggleFloor()
    }
  })
  useEffect(() => showFloor(), [floorKey, isPointedAt])

  const under = ({ coordinate, viewport, x, y }: PickingInfo) => {
    if (!coordinate || !waters) return null
    const raised = viewport && raisedAt(viewport)
    const [lng, lat] = raised
      ? placeUnder(viewport, [x, y], raised)
      : viewport && isBelow && seaFloor
        ? placeOnFloor(
            viewport,
            [x, y],
            (lng, lat) => depthAt(seaFloor, lng, lat),
            DEEPEST_M,
            level
          )
        : coordinate
    const region = regionAt(waters.grid, lng, lat, NEAR_CELLS)
    const water = region && waters.byId.get(region.id)
    if (!water) return null
    const depth = level !== null && seaFloor && depthAt(seaFloor, lng, lat)
    const cell =
      scene?.layer === "grid" && seaFloor
        ? locateCell(seaFloor.grid, lat, lng)
        : null
    return {
      water,
      lng,
      lat,
      depth: depth || null,
      cell: cell && seaFloor && cellSize(seaFloor.grid, cell),
    }
  }

  const cutUnder = ({ viewport, x, y }: PickingInfo) =>
    drawnCut && viewport && x >= 0
      ? sectionUnder(viewport, drawnCut, [x, y])
      : null

  // The drifters near the pointer, from anew once it has moved a little. Over
  // land the last ones stay
  const isMoving = useRef(false)
  const lookedAt = useRef<{ x: number; y: number } | null>(null)
  const look = (
    { viewport, x, y }: PickingInfo,
    at: ReturnType<typeof under>
  ) => {
    if (!onLook || !at || !viewport || isMoving.current) return
    const last = lookedAt.current
    if (last && Math.hypot(x - last.x, y - last.y) < LOOK_AGAIN_PX) return
    const origin = pathwaysOriginAt(viewport, x, y)
    if (!origin) return
    lookedAt.current = { x, y }
    onLook({
      lat: origin.latitude,
      lng: origin.longitude,
      radiusMeters: origin.radiusMeters,
      water: at.water.name,
    })
  }

  const leave = () => {
    lookedAt.current = null
    onLook?.(null)
  }

  // The camera goes where the scene is, once for each place: a phrase about
  // the same place only changes what is seen there, and may tilt it. It moves
  // once for a question and its answer (.kiro/steering/deckgl-and-map-patterns.md,
  // "When the camera moves")
  const isWide = useWideWindow()
  const isWhole = stage.area === WHOLE_REGION
  const area = isWhole && !isWide ? INLAND_REGION : stage.area
  // Samples hang below the surface: from above they are only dots
  const needsTilt = Boolean(
    scene &&
    (scene.layer === "tide" || needsFloor || scene.depths || scene.isTilted)
  )
  const focus: MapFocus | null =
    scene && area
      ? {
          key: [area.lat, area.lng, area.km, ...(scene.line ? ["section"] : [])]
            .map((x) => (typeof x === "number" ? x.toFixed(3) : x))
            .join(),
          bounds: isWhole ? boundsRound(area) : viewRound(area),
          pitch: needsTilt ? DEFAULT_3D_PITCH : pitchFor(area),
          // From the side: along its line there would be nothing to see
          ...(scene.line && {
            points: scene.line.map(([lat, lng]): [number, number] => [
              lng,
              lat,
            ]),
            pitch: SECTION_PITCH,
            bearing: bearingFacing(scene.line),
          }),
          // Close enough to tell the bottles of one sample apart
          ...(scene.sample && { maxZoom: SAMPLE_ZOOM }),
        }
      : null
  // Until it is known where that is, the camera stays where it is
  const [lastFocus, setLastFocus] = useState<MapFocus | null>(null)
  const [wentTo, setWentTo] = useState<{
    scene: string
    place: string
    area: Circle | null
    hasMoved: boolean
  }>({ scene: "", place: "", area: null, hasMoved: false })
  const place = scene ? placeOf(scene) : ""
  // Not again for more hours of the same scene, nor where the reader has moved
  // the map since or asks more about, nor for an answer that is in view
  const isThere =
    lastFocus !== null &&
    (wentTo.scene === scene?.key ||
      (isArriving &&
        !scene?.line &&
        area !== null &&
        wentTo.area !== null &&
        isInView(area, wentTo.area)) ||
      (wentTo.place === place && (wentTo.hasMoved || Boolean(scene?.isAsked))))
  // Only a click levels the map again: an answer or a question would tilt it
  // back and forth
  const mayTurn =
    (!isArriving && !scene?.isAsked) || (needsTilt && !lastFocus?.pitch)
  if (scene && (isPeek || scene.isWaiting)) {
    // The camera is the reader's until they click, or the answer is there
  } else if (
    scene
      ? focus && focus.key !== lastFocus?.key && !isThere
      : // A buoy can be looked at without a scene, until all is cleared
        lastFocus && !(staysPut && lastFocus.key.startsWith(BUOY_FOCUS))
  ) {
    setLastFocus(focus)
    setWentTo({ scene: scene?.key ?? "", place, area, hasMoved: false })
    // The map moves away under a pointer that is still
    setHover(null)
  } else if (focus && lastFocus && focus.pitch !== lastFocus.pitch && mayTurn)
    setLastFocus({ ...lastFocus, pitch: focus.pitch })
  const goToBuoy = ({ name, lat, lng }: Buoy) => {
    setLastFocus({
      key: BUOY_FOCUS + name,
      bounds: viewRound({ lat, lng, km: BUOY_KM }),
      // Going there is no reason to turn the map
      pitch: focus?.pitch ?? lastFocus?.pitch ?? 0,
    })
    // What is shown stays, and does not take the camera back. A click on
    // another phrase does
    setWentTo({
      scene: scene?.key ?? "",
      place: "",
      area: null,
      hasMoved: false,
    })
  }
  // One thing at a time: the waters give way to what is shown in them, but can
  // still be pointed at and picked
  const isPlace = !scene || scene.layer === "place"

  // The same list at every frame, or its shapes are worked out again at each
  const patches = useMemo(
    () =>
      plumes.map(({ outline }) => ({
        type: "Feature" as const,
        properties: {},
        geometry: outline,
      })),
    [plumes]
  )

  // Pointed at on the map, or by its name in an answer. The same lists while
  // it is the same: the map is drawn again at every frame of a scene
  const hoveredId = hover?.water.id
  // Where the drifters shown end up, when nothing is pointed at
  const into = scene?.into?.waters
  const lit = useMemo(
    () =>
      drawnOf(
        waters,
        pointed?.waters ?? (hoveredId ? [hoveredId] : (into ?? []))
      ),
    [waters, pointed, hoveredId, into]
  )
  const pickedId = picked?.id
  const chosen = useMemo(
    () => drawnOf(waters, pickedId ? [pickedId] : []),
    [waters, pickedId]
  )
  const isChosenLit = !pointed && hoveredId === pickedId
  const sceneRivers = scene?.rivers
  const rivers = useMemo(() => {
    const named = (sceneRivers ?? []).map(([name]) => name)
    return [
      ...(sceneRivers ?? []),
      ...(pointed?.rivers ?? [])
        .map(([name, ...at]): River => [plainName(name), ...at])
        .filter(([name]) => !named.includes(name)),
    ]
  }, [sceneRivers, pointed])

  const highlight = (
    id: string,
    { shapes, borders }: Outline,
    alpha: number,
    opacity = 1,
    parameters: typeof FLAT | typeof ON_TOP = FLAT
  ) => [
    new SolidPolygonLayer<Outline["shapes"][number]>({
      id: `water-${id}`,
      data: shapes,
      getPolygon: ({ polygon }) => polygon as never,
      getFillColor: [...LIT, alpha],
      opacity,
      updateTriggers: { getFillColor: alpha },
      parameters,
    }),
    new PathLayer<Outline["borders"][number]>({
      id: `water-${id}-border`,
      data: borders,
      getPath: ({ path }) => path,
      getColor: [...LIT, 255],
      getWidth: 3,
      widthUnits: "pixels",
      opacity,
      parameters,
    }),
    // The rest of its outline: the shape goes on inland, and is seen only up
    // to the shore
    new SolidPolygonLayer<Outline["shapes"][number], MaskExtensionProps>({
      id: `water-${id}-shore`,
      data: shapes,
      getPolygon: ({ polygon }) => polygon as never,
      getFillColor: [...LIT, 255],
      opacity,
      parameters,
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
      fillBounds={MODEL_WATERS}
      initialPitch={0}
      showScale={false}
      compactAttribution
      controls={controls}
      landPanels={landPanels}
      switches={switches}
      focus={lastFocus}
      staysPut={staysPut}
      sidePanel={sidePanel}
      footer={footer}
      heightClassName={heightClassName}
      startsFullscreen={startsFullscreen}
      onFullscreenChange={(isFullscreen) => {
        if (!isFullscreen) forgetFullscreen()
        onFullscreenChange?.(isFullscreen)
      }}
      // The raised sea covers it where it is all of the map
      bathymetry={scene?.layer === "tide" && !field?.within ? "off" : "on"}
      depthScale={depthScale}
      placeLabels={scene?.layer !== "tide"}
      floorField={
        field && level !== null
          ? {
              ...field,
              contour: null,
              depth: Number.isFinite(level) ? level : undefined,
            }
          : null
      }
      // Under data the basemap's own thin grey line, as on the other maps
      coastline={
        isPlace ? { color: [...WATER[theme], 255], width: 1.5 } : undefined
      }
      overlayLayers={({ isDark, viewState }) => [
        drawnCut &&
          cut?.slice &&
          stage.colours &&
          curtainLayer({
            id: "scene-section",
            section: drawnCut,
            ...cut.slice,
            scale: stage.colours,
            depthScale,
            bearing: viewState.bearing ?? 0,
          }),
        ...(scene
          ? modelGridLayers(scene, stage, isDark, viewState.zoom, hasFloor)
          : []),
        ...(scene ? sampleLayers(scene, hasFloor, viewState.zoom) : []),
        ...riverLayers(
          rivers,
          isDark,
          (pointed?.rivers ?? []).map(([name]) => plainName(name))
        ),
      ]}
      hoverTarget={hover ? "clickable" : "none"}
      onHover={(info) => {
        const onCut = cutUnder(info)
        cut?.onHover(onCut)
        // What is behind the curtain is not pointed at
        if (onCut) return setHover(null)
        const at = under(info)
        // Off the map, onto a panel that lies over it
        if (info.x < 0) leave()
        else look(info, at)
        setHover(
          at && {
            water: at.water,
            depth: at.depth,
            cell: at.cell,
            plume: plumeAt(plumes, at.lng, at.lat),
            x: info.x,
            y: info.y,
          }
        )
      }}
      onPointerLeave={() => {
        setHover(null)
        cut?.onHover(null)
        leave()
      }}
      onInteractingChange={(interacting) => {
        isMoving.current = interacting
        if (interacting) setWentTo((to) => ({ ...to, hasMoved: true }))
      }}
      onClick={(info) => {
        if (cutUnder(info)) return
        const at = under(info)
        // A tap has no hover before it
        look(info, at)
        if (at) onPick(at.water, at)
      }}
      layers={({ viewState, isDark }) => {
        if (!waters) return []
        // In steps, so that a layer is not made again at every frame of a zoom
        const zoom = Math.floor(viewState.zoom * 4) / 4
        const raised = picked && raisedAt(viewState)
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
            data: patches,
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
          // Over the borders, which would hide theirs. Not under the raised sea
          ...(lit.shapes.length && !isChosenLit && !heights
            ? highlight("hover", lit, isPlace ? 70 : 0)
            : []),
          // It stays while there is data, as an outline that hides none of it: on
          // the raised sea, which would hide it
          ...(picked
            ? highlight(
                "picked",
                raised ? raiseOutline(chosen, raised.liftAt) : chosen,
                isPlace ? 130 : 0,
                reducedMotion ? 1 : pickedOpacity,
                raised ? ON_TOP : FLAT
              )
            : []),
          // Over whatever is shown until then
          ...(isLoading
            ? [
                new ShimmerLayer<WaterShape>({
                  id: "water-loading",
                  data: waters.shapes,
                  getPolygon: ({ polygon }) => polygon as never,
                  getFillColor: SHIMMER[theme],
                  updateTriggers: { getFillColor: theme },
                  parameters: heights ? ON_TOP : FLAT,
                  isStill: reducedMotion,
                }),
              ]
            : []),
        ]
      }}
      overlay={({ viewport }) => {
        const raised = raisedAt(viewport)
        const named =
          raised &&
          stage.spot &&
          raisedViewport(viewport, raised).project([
            stage.spot.lng,
            stage.spot.lat,
          ])
        return (
          <>
            {cut && cut.points.length > 1 && (
              <SectionOverlay
                section={{
                  ...cut,
                  values: hold(cut.slice?.values),
                  valuesNext: hold(cut.slice?.valuesNext),
                  blend: cut.slice?.blend ?? 0,
                  focus: null,
                }}
                viewport={viewport}
                pointer={null}
              />
            )}
            {/* On a phone the legend says it: there is no room for both */}
            {named && scene && isWide && !hover && (
              <Tag x={named[0]} y={named[1]}>
                {scene.water}
                <span className="block font-normal tabular-nums">
                  {levelNow(scene, stage, system)}
                </span>
                <span
                  aria-hidden
                  className="absolute top-full left-1/2 h-3 border-l border-current"
                />
              </Tag>
            )}
            {scene?.deepest && !hover && (
              <Deepest
                viewport={viewport}
                deepest={scene.deepest}
                isBelow={isBelow}
              />
            )}
            <BuoyMarkers
              project={({ lng, lat }) =>
                (raised ? raisedViewport(viewport, raised) : viewport).project([
                  lng,
                  lat,
                ])
              }
              width={viewport.width}
              onEnter={() => setHover(null)}
              onHidden={goToBuoy}
            />
            {hover && (
              <Tag x={hover.x} y={hover.y}>
                {hover.water.name}
                {hover.depth !== null && (
                  <span className="block font-normal tabular-nums">
                    {roughDepth(hover.depth, system)} deep
                  </span>
                )}
                {hover.cell && (
                  <span className="block font-normal tabular-nums">
                    Cell of{" "}
                    {wordedMeasure(
                      hover.cell.map((m) => Math.round(m / 10) * 10),
                      "m",
                      system,
                      false,
                      "by"
                    )}
                  </span>
                )}
                {hover.plume && (
                  <span className="block font-normal">
                    Fresh patch, probably from the {hover.plume.river}
                  </span>
                )}
              </Tag>
            )}
          </>
        )
      }}
    />
  )
}

/** Half as wide as the deepest point's name, px */
const TAG_HALF = 85

/** Where the sea is deepest, on the floor */
function Deepest({
  viewport,
  deepest: [lat, lng, metres],
  isBelow,
}: {
  viewport: Viewport
  deepest: NonNullable<Scene["deepest"]>
  isBelow: boolean
}) {
  const [x, y] = viewport.project([
    lng,
    lat,
    isBelow ? depthZ(metres, viewport.zoom) : 0,
  ])
  return (
    <>
      <span
        aria-hidden
        className="pointer-events-none absolute top-0 left-0 z-[5] size-3 rounded-full border-2 border-white bg-amber-500 shadow"
        style={{ transform: `translate(${x}px, ${y}px) translate(-50%, -50%)` }}
      />
      {/* All of it on the map, also at the end of the model */}
      <Tag x={Math.max(TAG_HALF, Math.min(viewport.width - TAG_HALF, x))} y={y}>
        Deepest
        <span className="block font-normal tabular-nums">
          {roughDepth(metres, useUnitSystem())}
        </span>
      </Tag>
    </>
  )
}
