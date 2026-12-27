"use client"

import { useMemo, type ReactNode } from "react"
import type { LayersList } from "@deck.gl/core"
import { LineLayer, ScatterplotLayer, TextLayer } from "@deck.gl/layers"
import { LuPause, LuPlay } from "react-icons/lu"
import { RxCross2 } from "react-icons/rx"

import {
  everyNthLine,
  gridLines,
  gridWalls,
  layerDepth,
  LAYERS,
  type GridLine,
  type WallPost,
} from "@/lib/ocean/grid-lines"
import { tideAt, tideTrend } from "@/lib/ocean/tide"
import {
  shownUnit,
  signedLevel,
  wordedMeasure,
  type UnitSystem,
} from "@/lib/units"
import ColorLegend from "@/components/charts/color-legend"
import TimelineStrip from "@/components/charts/timeline-strip"
import {
  castColumnLayers,
  type CastColumn,
} from "@/components/map/deck/cast-layers"
import { SEA_LEVEL_OVERLAY } from "@/components/map/deck/deck-map"
import { driftPathLayer } from "@/components/map/deck/drifter-layers"
import {
  DRIFT_RAMP,
  DRIFT_RAMP_CSS,
  drifterColors,
  lineStyle,
  rimColor,
  withAlpha,
} from "@/components/map/deck/drifter-style"
import { fieldLayer } from "@/components/map/deck/field-layer"
import { heightLayer } from "@/components/map/deck/height-layer"
import { depthZ } from "@/components/map/deck/terrain"
import { MapPanel } from "@/components/map/map-panel"
import { useUnitSystem } from "@/components/settings/unit-system"
import PanelButton from "@/app/interactive/ocean/_shared/PanelButton"
import TimeDock from "@/app/interactive/ocean/_shared/TimeDock"
import SectionDock from "@/app/interactive/ocean/forecast/SectionDock"
import {
  formatValue,
  levelLabel,
  variableById,
} from "@/app/interactive/ocean/forecast/variables"

import type { GridCells } from "./gridCells"
import { inText } from "./places"
import SampleProfile from "./SampleProfile"
import { SAMPLED, type River, type Scene } from "./scenes"
import type { SeaFloor } from "./seaFloor"
import { fieldOf, placeAt, type Drift, type useScene } from "./useScene"

type Stage = ReturnType<typeof useScene>

const HOUR_MS = 3_600_000
const clock = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  weekday: "short",
  hour: "numeric",
})
/** At most this many drifters have their way drawn, or it is all lines */
const MAX_DRAWN = 600
/** A step of the time dock's arrows, hours */
const STEP_HOURS = 1
/** No fewer than this can be picked to play, as the assistant has it */
const MIN_HOURS = 3
/** The tide's curve has this many points an hour, for its dot to glide */
const PER_HOUR = 12
/** What is pointed at, on the map or in an answer */
export const LIT: [number, number, number] = [245, 158, 11]
const SAMPLE: [number, number, number] = [245, 158, 11]

/** What a scene shows, for its legend: "Salinity, river plume" */
export function titleOf(scene: Scene, system: UnitSystem): string {
  if (scene.layer === "tide") return "Water height"
  if (scene.layer === "depth") return "Depth of the sea floor"
  if (scene.layer === "plumes") return "River plume: surface salinity"
  if (scene.into) return `Drifters that end up in ${inText(scene.into.water)}`
  if (scene.layer === "drifters") return "Where the water goes"
  if (scene.layer === "arriving") return "Where the water comes from"
  if (scene.layer === "drifter")
    return scene.paths?.length === 1 ? "One drifter’s path" : "Drifters’ paths"
  if (scene.layer === "samples") return "Real samples, 2013-2023"
  if (scene.sample)
    return `Real sample: ${SAMPLED[scene.sample.variable].label.toLowerCase()}`
  if (scene.layer === "place") return scene.water
  if (scene.layer === "grid") return "The model’s grid"
  if (scene.layer === "section")
    return `Cross-section: ${variableById(scene.variable ?? "salt").label.toLowerCase()}`
  const level = scene.level ?? "surface"
  return `${variableById(scene.layer).label}, ${
    level === "surface" || level === "bottom"
      ? `at the ${level}`
      : `${levelLabel(level, system)} deep`
  }`
}

/** Over a wider area than this a plume's edge breaks up into scribble, km */
const EDGE_WITHIN_KM = 60
const hasEdge = (scene: Scene, { area }: Stage) =>
  scene.edge !== undefined && area !== null && area.km <= EDGE_WITHIN_KM

/** A scene's data, for the map's `layers` */
export function sceneLayers(
  scene: Scene,
  stage: Stage,
  isDark: boolean
): LayersList {
  if (stage.map && stage.heights)
    return [
      heightLayer({
        id: "scene-heights",
        ...stage.map,
        values: stage.map.values.array,
        valuesNext: stage.map.valuesNext.array,
        within: stage.map.within?.array,
        ...stage.heights,
      }),
    ]
  // Below the surface it is the map's own floor that wears it (WaterMap)
  if (stage.map && stage.depth !== null) return []
  if (stage.map)
    return [
      fieldLayer({
        id: "scene-field",
        ...stage.map,
        values: stage.map.values.array,
        valuesNext: stage.map.valuesNext.array,
        within: stage.map.within?.array,
        contour: hasEdge(scene, stage) ? { threshold: scene.edge! } : null,
        opacity: 0.94,
        parameters: SEA_LEVEL_OVERLAY,
      } as never),
    ]
  if (stage.drifts?.length) {
    const drifts = drawn(stage.drifts)
    const line = lineStyle(drifts.length)
    const { head } = drifterColors(isDark)
    return [
      driftPathLayer<Drift>({
        id: "scene-drifts",
        data: drifts,
        getPath: ({ path }: Drift) => path,
        getTimestamps: ({ hours }: Drift) => hours,
        // Before the first position there is nothing to draw
        currentTime: stage.hour,
        duration: stage.span,
        getColor: withAlpha(DRIFT_RAMP[0], line.alpha),
        getWidth: line.width,
        widthUnits: "pixels",
        capRounded: true,
        jointRounded: true,
        parameters: SEA_LEVEL_OVERLAY,
      } as never),
      new ScatterplotLayer<Drift>({
        id: "scene-drifters",
        data: drifts,
        getPosition: (drift) => placeAt(drift, stage.hour),
        // Not there yet, when it comes in later
        getRadius: ({ hours }) =>
          hours[0] > stage.hour && hours[0] > 0
            ? 0
            : Math.max(3, line.width * 1.3),
        radiusUnits: "pixels",
        getFillColor: withAlpha(head, 1),
        stroked: true,
        getLineColor: rimColor(withAlpha(head, 1)),
        getLineWidth: ({ hours }) =>
          hours[0] > stage.hour && hours[0] > 0 ? 0 : 1,
        lineWidthUnits: "pixels",
        updateTriggers: {
          getPosition: stage.hour,
          getRadius: [stage.hour, line.width],
          getLineWidth: stage.hour,
        },
        parameters: SEA_LEVEL_OVERLAY,
      }),
    ]
  }
  return []
}

const columnsOf = new WeakMap<Scene, CastColumn[]>()
/** Where samples were taken, and how deep: one list for each scene */
function columns(scene: Scene): CastColumn[] {
  let found = columnsOf.get(scene)
  if (!found) {
    found = (scene.points ?? []).map(([lat, lng], i) => ({
      lng,
      lat,
      depths: scene.depths?.[i] ?? [],
    }))
    columnsOf.set(scene, found)
  }
  return found
}

/**
 * The samples of a scene, for the map's `overlayLayers`: they are markers,
 * not to be cut along the coast. Down to their bottles where there is a floor.
 */
export function sampleLayers(
  scene: Scene,
  hasFloor: boolean,
  zoom: number
): LayersList {
  if (!scene.points) return []
  const casts = columns(scene)
  const isOne = Boolean(scene.sample)
  const color: [number, number, number, number] = [...SAMPLE, isOne ? 255 : 170]
  return [
    ...(hasFloor
      ? castColumnLayers({
          id: "scene-samples-below",
          casts,
          color,
          radius: isOne ? 4 : 2.5,
          width: isOne ? 2 : 1.25,
          zoom,
        })
      : []),
    new ScatterplotLayer<CastColumn>({
      id: "scene-samples",
      data: casts,
      getPosition: ({ lng, lat }) => [lng, lat],
      // Smaller over a line, which it would hide
      getRadius: (isOne ? 8 : 4.5) - (hasFloor && scene.depths ? 1 : 0),
      radiusUnits: "pixels",
      getFillColor: color,
      stroked: true,
      getLineColor: [60, 35, 0, 220],
      getLineWidth: 1,
      lineWidthUnits: "pixels",
      updateTriggers: { getRadius: hasFloor },
      parameters: { depthCompare: "always", depthWriteEnabled: false },
    }),
  ]
}

/** The lines are nowhere closer together than this */
const LINE_GAP_PX = 7
/** …nor, about, are those between the layers of depth */
const LAYER_GAP_PX = 4
const METRES_PER_PX = 78_271.5 * Math.cos((47.7 * Math.PI) / 180)
/** Every so many of the layers: what goes into all of them */
const LAYER_STEPS = [1, 2, 3, 5, 6, 10, 15, 30]

interface GridDrawn {
  lines: GridLine[]
  walls: ReturnType<typeof gridWalls>
  deepest: number
  /** By every how many layers */
  layers: Map<number, [WallPost, WallPost][]>
}
const drawnOf = new WeakMap<GridCells, Map<number, GridDrawn>>()
/** Every so many of the grid's lines: the same lists each time */
function gridDrawn(seaFloor: SeaFloor, cells: GridCells, every: number) {
  const found = drawnOf.get(cells) ?? new Map<number, GridDrawn>()
  drawnOf.set(cells, found)
  let drawn = found.get(every)
  if (!drawn) {
    const shown = cells.shown.array
    const isShown = (cell: number) => shown[cell] === 1
    const walls = cells.isCut
      ? gridWalls(seaFloor.grid, seaFloor.depths.array, isShown, every)
      : { sides: [], posts: [] }
    drawn = {
      lines: gridLines(seaFloor.grid, isShown, every),
      walls,
      deepest: walls.posts.reduce((most, [, , z]) => Math.max(most, z), 0),
      layers: new Map(),
    }
    found.set(every, drawn)
  }
  return drawn
}

/** The lines between layers along the cut, from the surface to the floor */
function layersOf({ walls, deepest, layers }: GridDrawn, zoom: number) {
  const tallPx = (-depthZ(deepest, zoom) * 2 ** zoom) / METRES_PER_PX
  const step =
    LAYER_STEPS.find((step) => (tallPx * step) / LAYERS >= LAYER_GAP_PX) ??
    LAYERS
  let lines = layers.get(step)
  if (!lines) {
    const levels = Array.from({ length: LAYERS / step + 1 }, (_, i) => i * step)
    const at = ([lng, lat, depth]: WallPost, layer: number): WallPost => [
      lng,
      lat,
      layerDepth(depth, layer),
    ]
    lines = levels.flatMap((layer) =>
      walls.sides.map(([a, b]): [WallPost, WallPost] => [
        at(a, layer),
        at(b, layer),
      ])
    )
    layers.set(step, lines)
  }
  return lines
}

/**
 * The model's grid, for the map's `overlayLayers`: it is not cut along the
 * coast, as the model's own coast goes in steps. Where the sea goes on past
 * the waters shown it does not fade as a field does (weightsRound): the grid's
 * cross-section is there, down to the floor if the map has one.
 */
export function modelGridLayers(
  scene: Scene,
  { seaFloor, gridCells }: Pick<Stage, "seaFloor" | "gridCells">,
  isDark: boolean,
  zoom: number,
  hasFloor: boolean
): LayersList {
  if (scene.layer !== "grid" || !seaFloor || !gridCells) return []
  const drawn = gridDrawn(
    seaFloor,
    gridCells,
    everyNthLine(seaFloor.grid, zoom, LINE_GAP_PX)
  )
  const shared = {
    getColor: (isDark ? [186, 230, 253, 150] : [3, 60, 100, 150]) as [
      number,
      number,
      number,
      number,
    ],
    getWidth: 1,
    widthUnits: "pixels",
    parameters: { depthCompare: "always", depthWriteEnabled: false },
  } as const
  const z = depthZ(1000, zoom)
  const below = ([lng, lat, depth]: WallPost): WallPost => [
    lng,
    lat,
    depth && depthZ(depth, zoom),
  ]
  return [
    ...(hasFloor && gridCells.isCut
      ? [
          new LineLayer<[WallPost, WallPost]>({
            ...shared,
            id: "scene-grid-layers",
            data: layersOf(drawn, zoom),
            getSourcePosition: ([from]) => below(from),
            getTargetPosition: ([, to]) => below(to),
            updateTriggers: {
              getColor: isDark,
              getSourcePosition: z,
              getTargetPosition: z,
            },
          }),
          new LineLayer<WallPost>({
            ...shared,
            id: "scene-grid-posts",
            data: drawn.walls.posts,
            getSourcePosition: ([lng, lat]) => [lng, lat, 0],
            getTargetPosition: below,
            updateTriggers: { getColor: isDark, getTargetPosition: z },
          }),
        ]
      : []),
    new LineLayer<GridLine>({
      ...shared,
      id: "scene-grid",
      data: drawn.lines,
      getSourcePosition: ([from]) => from,
      getTargetPosition: ([, to]) => to,
      updateTriggers: { getColor: isDark },
    }),
  ]
}

/** The sea level at a scene's water now, "+1.92 m, rising", if it is known */
export function levelNow(
  { tide }: Scene,
  { time }: Stage,
  system: UnitSystem
): string | null {
  if (!tide || time === null) return null
  const metres = tide.metres.map((level) => level ?? NaN)
  const hour = (time - Date.parse(tide.start)) / HOUR_MS
  const level = tideAt(metres, hour)
  return Number.isNaN(level)
    ? null
    : signedLevel(level, system) + tideTrend(metres, hour)
}

/** "about 270 m" or "about 870 ft", as the assistant is told it: no more is known */
export const roughDepth = (metres: number, system: UnitSystem) => {
  const { name, toShown } = shownUnit("m", system)
  const rough = Number(toShown(metres).toPrecision(2)).toLocaleString("en-US")
  return `about ${rough} ${name}`
}

/** Rivers' mouths, named: over the land, where they come from */
export function riverLayers(
  rivers: River[],
  isDark: boolean,
  /** The names of those pointed at */
  lit: readonly string[]
): LayersList {
  if (!rivers.length) return []
  const ink: [number, number, number] = isDark ? [220, 235, 255] : [15, 50, 90]
  const halo: [number, number, number] = isDark ? [10, 16, 28] : [255, 255, 255]
  const shared = {
    data: rivers,
    getPosition: ([, lat, lng]: River): [number, number] => [lng, lat],
    pickable: false,
  }
  return [
    new ScatterplotLayer<River>({
      ...shared,
      id: "scene-river-mouths",
      getRadius: ([name]) => (lit.includes(name) ? 8 : 4),
      radiusUnits: "pixels",
      getFillColor: ([name]) => (lit.includes(name) ? LIT : ink),
      updateTriggers: { getRadius: lit.join(), getFillColor: lit.join() },
      stroked: true,
      getLineColor: halo,
      getLineWidth: 1.5,
      lineWidthUnits: "pixels",
    }),
    new TextLayer<River>({
      ...shared,
      id: "scene-river-names",
      getText: ([name]) => name,
      getSize: 13,
      getColor: ink,
      // To the right of the mouth: the land is east of nearly all of them
      getTextAnchor: "start",
      getAlignmentBaseline: "center",
      getPixelOffset: [9, 0],
      fontFamily: "system-ui, sans-serif",
      fontWeight: 600,
      fontSettings: { sdf: true },
      outlineWidth: 4,
      outlineColor: halo,
      // Over the hills, not in them
      parameters: { depthCompare: "always" },
    }),
  ]
}

const thinned = new WeakMap<Drift[], Drift[]>()
/** The same list each time, so that deck.gl need not look at it again */
function drawn(drifts: Drift[]) {
  let some = thinned.get(drifts)
  if (!some) {
    const every = Math.ceil(drifts.length / MAX_DRAWN)
    some = drifts.filter((_, i) => i % every === 0)
    thinned.set(drifts, some)
  }
  return some
}

/** What the colours mean, in the card that finds itself a place on the land */
export function SceneLegend({
  scene,
  stage,
  isSmall = false,
}: {
  scene: Scene
  stage: Stage
  /** Only what is needed to read the map: the answer says the rest */
  isSmall?: boolean
}) {
  const field =
    scene.layer === "section"
      ? { variable: scene.variable ?? "salt" }
      : fieldOf(scene)
  const cells = scene.cells ?? stage.gridCells?.size
  const system = useUnitSystem()
  // Told in whole or half km: as they are, or to a tenth of a mile
  const kmText = (km: number) =>
    system === "metric" ? `${km} km` : shownUnit("km", system).text(km, 1)
  return (
    <div data-testid="scene-legend" className="space-y-1">
      <p
        className={`${isSmall ? "pr-5 text-xs" : "text-sm"} leading-tight font-semibold`}
      >
        {titleOf(scene, system)}
      </p>
      {scene.layer !== "place" && scene.layer !== "tide" && !isSmall && (
        <p className="opacity-80">
          {stage.section && stage.section.points !== scene.line
            ? "Along your own line"
            : scene.into
              ? `From ${inText(scene.water)}`
              : scene.water}
        </p>
      )}
      {field && stage.colours && !stage.heights && (
        <ColorLegend
          scale={stage.colours}
          unit={shownUnit(variableById(field.variable).units, system)}
          format={(value, digits = variableById(field.variable).digits) =>
            value.toFixed(digits)
          }
          marks={scene.edge === undefined ? undefined : [scene.edge]}
        />
      )}
      {scene.layer === "depth" && stage.colours && (
        <ColorLegend
          scale={stage.colours}
          unit={shownUnit("m", system)}
          format={(value) => Math.round(value).toLocaleString("en-US")}
        />
      )}
      {scene.layer === "tide" && (
        <p>
          {isSmall
            ? scene.waters.length > 0 && (
                <>
                  {scene.water}
                  <span className="block tabular-nums">
                    {levelNow(scene, stage, system)}
                  </span>
                </>
              )
            : "The sea stands as high as the tide, drawn much taller than life. Heights are from about mean sea level."}
        </p>
      )}
      {scene.edge !== undefined && (
        <p>
          {hasEdge(scene, stage) ? "Inside the line: fresher" : "Fresher"} than{" "}
          {formatValue(variableById("salt"), scene.edge, system)}
          {!isSmall && `, probably from the ${scene.river}`}
        </p>
      )}
      {stage.drifts &&
        (stage.drifts.length ? (
          <>
            <div
              className="h-2 rounded-sm"
              style={{ background: DRIFT_RAMP_CSS }}
            />
            <p className="flex justify-between">
              <span>Start</span>
              <span>
                {Math.round(stage.span)} {isSmall ? "h" : "hours"} later
              </span>
            </p>
            {scene.km ? (
              scene.km.map(([path, straight], i) => (
                <p key={i}>
                  {kmText(path)} along its path, {kmText(straight)} as the crow
                  flies
                </p>
              ))
            ) : isSmall ? null : (
              <p>
                {stage.drifts.length} simulated{" "}
                {stage.drifts.length === 1 ? "drifter" : "drifters"}
                {/* None are there at first (driftsOf) */}
                {scene.layer === "drifters" &&
                  stage.drifts.every(({ hours }) => hours[0] > 0) &&
                  ", from where they come in"}
              </p>
            )}
          </>
        ) : (
          <p>No simulated drifter does this in these hours.</p>
        ))}
      {scene.sample && <SampleProfile sample={scene.sample} />}
      {cells && (
        <p>
          {cells.across
            ? `${cells.count.toLocaleString("en-US")} cells, ${wordedMeasure(
                // One size, where they are as good as the same
                [...new Set(cells.across.map((m) => +m.toPrecision(2)))],
                "m",
                system
              )} across`
            : "Too small for the grid: no cell is in this water"}
        </p>
      )}
      {scene.layer === "grid" && !isSmall && (
        <p className="opacity-80">
          The model has one value for each cell and layer of depth. Zoomed out,
          only every few lines are drawn.
          {stage.gridCells?.isCut &&
            ` Where the sea goes on, the tilted map has its ${LAYERS} layers from the side. Click another water to add its grid.`}
        </p>
      )}
      {scene.layer === "section" && !isSmall && (
        <p className="opacity-80">
          The map draws depths larger than life; the numbers on it are the true
          ones. Drag A or B to move the line.
        </p>
      )}
      {scene.casts !== undefined && (
        <p>
          {scene.casts.toLocaleString("en-US")} times that bottles were lowered
          here
        </p>
      )}
    </div>
  )
}

const statusOf = (stage: Stage) =>
  stage.error ? "Could not be loaded" : stage.isWaiting ? "Loading…" : null

/**
 * On a phone, in a corner of the map: the legend, and the time that is shown
 * with a button to hold it. There is no room for a strip to drag through it.
 */
export function SceneCard({
  scene,
  stage,
  onClose,
  className,
}: {
  scene: Scene
  stage: Stage
  onClose: () => void
  className: string
}) {
  const status = statusOf(stage)
  return (
    <MapPanel
      className={`${scene.sample ? "w-44" : "w-36"} rounded px-2 py-1.5 text-[11px] leading-tight ${className}`}
    >
      <SceneLegend scene={scene} stage={stage} isSmall />
      {(status || stage.time !== null) && (
        <div className="mt-1.5 flex items-center gap-2">
          {stage.time !== null && (
            <PanelButton
              aria-label={stage.playing ? "Pause" : "Play"}
              onClick={() => stage.setPlaying(!stage.playing)}
            >
              {stage.playing ? (
                <LuPause className="fill-current" />
              ) : (
                <LuPlay className="fill-current" />
              )}
            </PanelButton>
          )}
          <span className="font-semibold tabular-nums">
            {status ?? clock.format(stage.time!)}
          </span>
        </div>
      )}
      <button
        type="button"
        aria-label="Show all the waters"
        // Larger to a finger than it looks
        className="absolute -top-1 -right-1 flex size-9 cursor-pointer items-center justify-center"
        onClick={onClose}
      >
        <RxCross2 />
      </button>
    </MapPanel>
  )
}

/**
 * The first and last hour of the whole forecast, UTC ms, where an answer plays
 * only some of it: else null. Drifters have a forecast of their own, which can
 * go on after the tide's. Not of single ones: their paths come with the
 * answer, for just the hours they have.
 */
export function forecastRound(
  { layer, from, to, tide, paths }: Scene,
  { driftHours }: Pick<Stage, "driftHours">
): [first: number, last: number] | null {
  if (!from || !to || !tide || paths) return null
  const isDrift = layer === "drifters" || layer === "arriving"
  // Not known until they are loaded
  if (isDrift && !driftHours) return null
  const start = Date.parse(tide.start)
  const [first, last] = driftHours
    ? [driftHours.set.times[0], driftHours.set.times.at(-1)!]
    : [start, start + (tide.metres.length - 1) * HOUR_MS]
  const [begin, end] = [Date.parse(from), Date.parse(to)]
  return begin > first || end < last
    ? [Math.min(first, begin), Math.max(last, end)]
    : null
}

/**
 * The scene's time, under the map. The strip to drag through it is the tide's
 * curve, whatever is shown: most of what happens here goes with the tide.
 */
export function SceneDock({
  scene,
  stage,
  onClose,
}: {
  scene: Scene
  stage: Stage
  /** Without it there is no button to close the scene */
  onClose?: () => void
}) {
  const { from, span } = stage
  const { tide } = scene
  const system = useUnitSystem()
  const [first, last] = forecastRound(scene, stage) ?? [null, null]
  const isPart = first !== null
  const strip = useMemo(() => {
    if (from === null || !tide) return null
    const metres = tide.metres.map((level) => level ?? NaN)
    const start = Date.parse(tide.start)
    // Of a part of the forecast, the rest is there too: to play more of it
    const begin = first ?? from
    const hours = last === null ? span : (last - begin) / HOUR_MS
    const offset = (begin - start) / HOUR_MS
    const count = Math.round(hours * PER_HOUR) + 1
    return {
      metres,
      start,
      first: begin,
      times: Array.from(
        { length: count },
        (_, i) => begin + (i / PER_HOUR) * HOUR_MS
      ),
      levels: Array.from({ length: count }, (_, i) =>
        tideAt(metres, offset + i / PER_HOUR)
      ),
    }
  }, [from, span, tide, first, last])
  /** Where the scene's hour 0 is on the strip */
  const skipped =
    strip && from !== null
      ? Math.round(((from - strip.first) / HOUR_MS) * PER_HOUR)
      : 0
  const close = onClose && <CloseScene onClose={onClose} />
  const trend =
    strip &&
    stage.time !== null &&
    tideTrend(strip.metres, (stage.time - strip.start) / HOUR_MS).slice(2)
  const status = statusOf(stage) ?? (trend ? `Tide ${trend}` : null)
  if (stage.time === null)
    return (
      <Docked>
        <span className="flex-1 text-sm">{status ?? scene.water}</span>
        {close}
      </Docked>
    )
  const step = (direction: -1 | 1) =>
    stage.setHour(
      Math.min(stage.span, Math.max(0, stage.hour + direction * STEP_HOURS))
    )
  if (stage.section && stage.colours) {
    // eslint-disable-next-line react-hooks/purity -- as good as still
    const now = from === null ? -1 : (Date.now() - from) / HOUR_MS
    return (
      <SectionDock
        {...stage.section}
        label={clock.format(stage.time)}
        status={status}
        playing={stage.playing}
        onTogglePlay={() => stage.setPlaying(!stage.playing)}
        onStep={step}
        hour={stage.hour}
        lastHour={span}
        nowHour={now >= 0 && now <= span ? now : null}
        onHour={stage.setHour}
        hourText={clock.format(stage.time)}
        // Once it is moved they are elsewhere
        ends={stage.section.points === scene.line ? scene.ends : undefined}
        section={stage.section.drawn}
        scale={stage.colours}
        variable={variableById(scene.variable ?? "salt")}
        onClose={() => onClose?.()}
      />
    )
  }
  return (
    <TimeDock
      label={clock.format(stage.time)}
      status={status}
      playing={stage.playing}
      onTogglePlay={() => stage.setPlaying(!stage.playing)}
      onStep={step}
      unit="hour"
      extra={close}
    >
      {strip && (
        <TimelineStrip
          label={`Time, on the tide at ${tide!.where}`}
          times={strip.times}
          values={strip.levels}
          selectedIndex={skipped + Math.round(stage.hour * PER_HOUR)}
          onSelectIndex={(i) => stage.setHour((i - skipped) / PER_HOUR)}
          clip={
            isPart
              ? {
                  from: skipped,
                  to: skipped + Math.round(span * PER_HOUR),
                  step: PER_HOUR,
                  least: MIN_HOURS * PER_HOUR,
                  onChange: (first, last) =>
                    stage.setHours(strip.times[first], strip.times[last]),
                }
              : undefined
          }
          formatValue={(level) => `sea level ${signedLevel(level, system)}`}
          formatTime={(time) => clock.format(time)}
          ticks={ticksOf(strip.times[0], strip.times.at(-1)!)}
        />
      )}
    </TimeDock>
  )
}

export const CloseScene = ({ onClose }: { onClose: () => void }) => (
  <PanelButton aria-label="Show all the waters" onClick={onClose}>
    <RxCross2 />
  </PanelButton>
)

const hourOfDay = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  hour: "numeric",
  hourCycle: "h23",
})

/** Every third, sixth or twelfth hour of the day: about four to six */
function ticksOf(from: number, to: number) {
  const hours = (to - from) / HOUR_MS
  const every = hours > 36 ? 12 : hours > 12 ? 6 : 3
  const ticks = []
  for (
    let time = Math.ceil(from / HOUR_MS) * HOUR_MS;
    time <= to;
    time += HOUR_MS
  )
    if (Number(hourOfDay.format(time)) % every === 0)
      ticks.push({ time, label: clock.format(time) })
  return ticks
}

const Docked = ({ children }: { children: ReactNode }) => (
  <MapPanel
    className="flex items-center gap-3 px-2.5 py-1.5"
    onPointerMove={(e) => e.stopPropagation()}
  >
    {children}
  </MapPanel>
)
