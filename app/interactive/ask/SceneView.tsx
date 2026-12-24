"use client"

import { useMemo, type ReactNode } from "react"
import type { LayersList, Viewport } from "@deck.gl/core"
import { ScatterplotLayer, TextLayer } from "@deck.gl/layers"
import { RxCross2 } from "react-icons/rx"

import { FEET, signedFeet, tideAt, tideTrend } from "@/lib/ocean/tide"
import ColorLegend from "@/components/charts/color-legend"
import TimelineStrip from "@/components/charts/timeline-strip"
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
import { MapPanel } from "@/components/map/map-panel"
import PanelButton from "@/app/interactive/ocean/_shared/PanelButton"
import TimeDock from "@/app/interactive/ocean/_shared/TimeDock"
import {
  formatValue,
  levelLabel,
  variableById,
} from "@/app/interactive/ocean/forecast/variables"

import type { Circle, Scene } from "./scenes"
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
/** The tide's curve has this many points an hour, for its dot to glide */
const PER_HOUR = 12
const SAMPLE: [number, number, number] = [245, 158, 11]

/** What a scene shows, for its legend: "Salinity, river plume" */
export function titleOf(scene: Scene): string {
  if (scene.layer === "tide") return "Tide: sea level"
  if (scene.layer === "plumes") return "River plume: surface salinity"
  if (scene.layer === "drifters") return "Where the water goes"
  if (scene.layer === "arriving") return "Where the water comes from"
  if (scene.layer === "samples") return "Real samples, 2013-2023"
  if (scene.layer === "place") return scene.water
  const level = scene.level ?? "surface"
  return `${variableById(scene.layer).label}, ${
    level === "surface" || level === "bottom"
      ? `at the ${level}`
      : `${levelLabel(level)} deep`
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
  if (stage.map)
    return [
      fieldLayer({
        id: "scene-field",
        ...stage.map,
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
        getRadius: Math.max(3, line.width * 1.3),
        radiusUnits: "pixels",
        getFillColor: withAlpha(head, 1),
        stroked: true,
        getLineColor: rimColor(withAlpha(head, 1)),
        getLineWidth: 1,
        lineWidthUnits: "pixels",
        updateTriggers: { getPosition: stage.hour },
        parameters: SEA_LEVEL_OVERLAY,
      }),
    ]
  }
  if (scene.points)
    return [
      new ScatterplotLayer<[number, number]>({
        id: "scene-samples",
        data: scene.points,
        getPosition: ([lat, lng]) => [lng, lat],
        getRadius: 4.5,
        radiusUnits: "pixels",
        getFillColor: [...SAMPLE, 170],
        stroked: true,
        getLineColor: [60, 35, 0, 220],
        getLineWidth: 1,
        lineWidthUnits: "pixels",
        parameters: SEA_LEVEL_OVERLAY,
      }),
    ]
  return []
}

/** The mouths of the rivers, named: over the land, where they come from */
export function riverLayers(scene: Scene, isDark: boolean): LayersList {
  if (!scene.rivers?.length) return []
  type River = NonNullable<Scene["rivers"]>[number]
  const ink: [number, number, number] = isDark ? [220, 235, 255] : [15, 50, 90]
  const halo: [number, number, number] = isDark ? [10, 16, 28] : [255, 255, 255]
  const shared = {
    data: scene.rivers,
    getPosition: ([, lat, lng]: River): [number, number] => [lng, lat],
    pickable: false,
  }
  return [
    new ScatterplotLayer<River>({
      ...shared,
      id: "scene-river-mouths",
      getRadius: 4,
      radiusUnits: "pixels",
      getFillColor: ink,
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

/**
 * All but a circle of the map, dimmed: the circle's edge fades. In the
 * tilted view it lies on the water like the map, as an ellipse.
 */
export function Spotlight({
  circle: { lat, lng, km },
  viewport,
}: {
  circle: Circle
  viewport: Viewport
}) {
  const degrees = km / 111.2
  const [x, y] = viewport.project([lng, lat])
  const [east] = viewport.project([
    lng + degrees / Math.cos((lat * Math.PI) / 180),
    lat,
  ])
  const [, north] = viewport.project([lng, lat + degrees])
  const [, south] = viewport.project([lng, lat - degrees])
  const radius = { x: Math.abs(east - x), y: Math.abs(south - north) / 2 }
  const size = `${Math.round(radius.x)}px ${Math.round(radius.y)}px`
  return (
    <div
      aria-hidden
      data-testid="spotlight"
      className="pointer-events-none absolute inset-0 z-[4] animate-in duration-700 fade-in motion-reduce:animate-none"
      style={{
        background: `radial-gradient(ellipse ${size} at ${Math.round(x)}px ${Math.round(y)}px, transparent 82%, color-mix(in oklab, var(--background) 45%, transparent) 104%, color-mix(in oklab, var(--background) 86%, transparent) 135%)`,
      }}
    />
  )
}

/** What the colours mean, in the card that finds itself a place on the land */
export function SceneLegend({ scene, stage }: { scene: Scene; stage: Stage }) {
  const field = fieldOf(scene)
  return (
    <div data-testid="scene-legend" className="space-y-1">
      <p className="text-sm leading-tight font-semibold">{titleOf(scene)}</p>
      {scene.layer !== "place" && <p className="opacity-80">{scene.water}</p>}
      {field && stage.colours && (
        <ColorLegend
          scale={stage.colours}
          units={
            field.variable === "zeta"
              ? "ft"
              : variableById(field.variable).units
          }
          format={(value) =>
            field.variable === "zeta"
              ? signedFeet(value * FEET).replace(/ ?ft$/, "")
              : value.toFixed(variableById(field.variable).digits)
          }
          marks={scene.edge === undefined ? undefined : [scene.edge]}
        />
      )}
      {scene.layer === "tide" && <p>From mean sea level</p>}
      {scene.edge !== undefined && (
        <p>
          {hasEdge(scene, stage) ? "Inside the line: fresher" : "Fresher"} than{" "}
          {formatValue(variableById("salt"), scene.edge)}, probably from the{" "}
          {scene.river}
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
              <span>{Math.round(stage.span)} hours later</span>
            </p>
            <p>
              {stage.drifts.length} simulated{" "}
              {stage.drifts.length === 1 ? "drifter" : "drifters"}
            </p>
          </>
        ) : (
          <p>No simulated drifter does this in these hours.</p>
        ))}
      {scene.casts !== undefined && (
        <p>
          {scene.casts.toLocaleString("en-US")} times that bottles were lowered
          here
        </p>
      )}
    </div>
  )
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
  const strip = useMemo(() => {
    if (from === null || !tide) return null
    const metres = tide.metres.map((level) => level ?? NaN)
    const offset = (from - Date.parse(tide.start)) / HOUR_MS
    const count = Math.round(span * PER_HOUR) + 1
    return {
      metres,
      offset,
      times: Array.from(
        { length: count },
        (_, i) => from + (i / PER_HOUR) * HOUR_MS
      ),
      feet: Array.from(
        { length: count },
        (_, i) => tideAt(metres, offset + i / PER_HOUR) * FEET
      ),
    }
  }, [from, span, tide])
  const close = onClose && <CloseScene onClose={onClose} />
  const trend =
    strip && tideTrend(strip.metres, strip.offset + stage.hour).slice(2)
  const status = stage.error
    ? "Could not be loaded"
    : stage.isWaiting
      ? "Loading…"
      : trend
        ? `Tide ${trend}`
        : null
  if (stage.time === null)
    return (
      <Docked>
        <span className="flex-1 text-sm">{status ?? scene.water}</span>
        {close}
      </Docked>
    )
  return (
    <TimeDock
      label={clock.format(stage.time)}
      status={status}
      playing={stage.playing}
      onTogglePlay={() => stage.setPlaying(!stage.playing)}
      onStep={(direction) =>
        stage.setHour(
          Math.min(stage.span, Math.max(0, stage.hour + direction * STEP_HOURS))
        )
      }
      unit="hour"
      extra={close}
    >
      {strip && (
        <TimelineStrip
          label={`Time, on the tide at ${tide!.where}`}
          times={strip.times}
          values={strip.feet}
          selectedIndex={Math.round(stage.hour * PER_HOUR)}
          onSelectIndex={(i) => stage.setHour(i / PER_HOUR)}
          formatValue={(feet) => `sea level ${signedFeet(feet)}`}
          formatTime={(time) => clock.format(time)}
          ticks={ticksOf(strip.times[0], strip.times.at(-1)!)}
        />
      )}
    </TimeDock>
  )
}

export const CloseScene = ({ onClose }: { onClose: () => void }) => (
  <PanelButton aria-label="Show the whole map" onClick={onClose}>
    <RxCross2 />
  </PanelButton>
)

const hourOfDay = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/Los_Angeles",
  hour: "numeric",
  hourCycle: "h23",
})

/** Every sixth hour of the day, or the third when that is too few */
function ticksOf(from: number, to: number) {
  const every = to - from > 12 * HOUR_MS ? 6 : 3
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
