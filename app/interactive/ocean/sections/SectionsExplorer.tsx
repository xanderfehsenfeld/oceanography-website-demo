"use client"

import { ReactNode, useEffect, useMemo, useState } from "react"
import dynamic from "next/dynamic"

import {
  divergingBlueRed,
  makeColorScale,
  sequential,
  type SequentialName,
} from "@/lib/ocean/colormap"
import { fetchSectionValues } from "@/lib/ocean/fetchers"
import { frameMeans, placeNear, smoothAlongLine } from "@/lib/ocean/sections"
import type { SectionsManifest, SectionVariable } from "@/lib/ocean/types"
import { shownUnit, wordedMeasure } from "@/lib/units"
import { mapCamera, oneOf, text, useUrlState } from "@/lib/url-state"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "@/components/ui/select"
import { Skeleton } from "@/components/ui/skeleton"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import ColorLegend from "@/components/charts/color-legend"
import SectionPlot, {
  type SectionHover,
} from "@/components/charts/section-plot"
import TimelineStrip from "@/components/charts/timeline-strip"
import { ClientMapViewLoadingSkeleton } from "@/components/map/client-map-view"
import { ModelCheckNote, useModelCheck } from "@/components/map/model-check"
import { useUnitSystem } from "@/components/settings/unit-system"

import DataNotice from "../_shared/DataNotice"
import ExplorerLayout, { type PageAbout } from "../_shared/ExplorerLayout"
import TimeDock from "../_shared/TimeDock"
import { useMonthClock } from "../_shared/useMonthClock"
import {
  formatMonthTime,
  monthLabel,
  signed,
  useOcean,
} from "../_shared/useOcean"
import { useReducedMotion } from "../_shared/useReducedMotion"
import { useStartCamera } from "../_shared/useStartCamera"
import { monthIndex, monthKey } from "../hypoxia/months"

// deck.gl needs WebGL, so the map only renders in the browser
const SectionMap = dynamic(() => import("./SectionMap"), {
  ssr: false,
  loading: ClientMapViewLoadingSkeleton,
})

type Tracer = Exclude<SectionVariable, "along">

/** Ramps as on the Daily Ocean Surface Explorer: one hue per variable */
const VARIABLES: {
  id: Tracer
  short: string
  ramp: SequentialName
  digits: number
}[] = [
  { id: "temp", short: "Temp", ramp: "oranges", digits: 1 },
  { id: "salt", short: "Salt", ramp: "blues", digits: 1 },
  { id: "oxygen", short: "Oxygen", ramp: "purples", digits: 1 },
]
const TRACERS = VARIABLES.map((v) => v.id)

const MODES = ["month", "average", "anomaly"] as const
type Mode = (typeof MODES)[number]

const URL_STATE = {
  section: text("s", /^[a-z]+$/, "salish"),
  variable: oneOf("v", TRACERS, "salt"),
  month: text("t", /^\d{4}-\d{2}$/),
  mode: oneOf("mode", MODES, "month"),
  flow: oneOf("flow", ["on", "off"] as const, "on"),
  /** lat, lng, zoom */
  camera: mapCamera("c"),
}

// August 2021: late summer, when Hood Canal's deep water is lowest in
// oxygen and upwelled water lies on the shelf
const DEFAULT_MONTH = "2021-08"
/** Playback: how long each month takes. Frames in between are blends. */
const MONTH_MS = 600
/** Slower mean flow than this (m/s) is treated as no flow either way */
const STILL = 0.01
/**
 * Lines whose sea floor is deeper than this get a square-root depth axis,
 * which gives the top of the water column more room
 */
const STRETCH_BELOW_M = 400
const MONTH_NAMES = Array.from({ length: 12 }, (_, m) =>
  new Date(Date.UTC(2001, m, 1)).toLocaleDateString("en-US", {
    month: "long",
    timeZone: "UTC",
  })
)

/**
 * Where to put the camera (lat, lng, site zoom) so all three lines, which
 * run from 46.5 to 48.5 N, sit between the card at the top of the map and
 * the map's credits and the time controls at its bottom. (7 is as far out
 * as the map zooms.)
 */
const NARROW_CAMERA = [47.05, -123.68, 7]
// Further north in a low window, where the map has less height than the lines:
// the ends of the longest, in the north, are then what stays in view
const wideCamera = () => [window.innerHeight < 800 ? 47.3 : 47, -123.4, 7]

function frameCache(size: number, monthCount: number, hasClimatology: boolean) {
  const caches = new WeakMap<Float32Array, Map<string, Float32Array>>()
  return (all: Float32Array | null, m: number, as: Mode) => {
    if (!all || (as !== "month" && !hasClimatology)) return null
    let cache = caches.get(all)
    if (!cache) caches.set(all, (cache = new Map()))
    const key = `${as}/${m}`
    let out = cache.get(key)
    if (!out) {
      const of = (f: number) => all.subarray(f * size, (f + 1) * size)
      const normal = of(monthCount + (m % 12))
      if (as === "month") out = of(m)
      else if (as === "average") out = normal
      else out = of(m).map((v, i) => v - normal[i])
      cache.set(key, out)
    }
    return out
  }
}

/** Casts this close to a line are used to check it */
const NEAR_LINE_KM = 10

export default function SectionsExplorer({
  children,
  about,
}: {
  children: ReactNode
  about: PageAbout
}) {
  const { values: url, set, record, ready } = useUrlState(URL_STATE)
  const reducedMotion = useReducedMotion()

  const { data: manifest, error: manifestError } = useOcean<SectionsManifest>([
    "ocean",
    "sections-manifest",
  ])
  const section =
    manifest?.sections.find((s) => s.id === url.section) ??
    manifest?.sections[0]
  const variable = url.variable
  const mode = url.mode
  const showFlow = url.flow === "on"

  const { data: depths } = useOcean<Float32Array>(
    section ? ["ocean", "section-depths", section.id] : null
  )
  const { data: values, error: valuesError } = useOcean<Float32Array>(
    section ? ["ocean", "section-values", section.id, variable] : null
  )
  const { data: flowValues } = useOcean<Float32Array>(
    section && showFlow
      ? ["ocean", "section-values", section.id, "along"]
      : null
  )

  // Once the first picture is up, fetch the section's other variables too,
  // so that switching between them doesn't wait on the network either.
  const sectionId = section?.id
  useEffect(() => {
    if (!sectionId || !values) return
    for (const v of [...TRACERS, "along"] as SectionVariable[])
      fetchSectionValues(sectionId, v).catch(() => undefined)
  }, [sectionId, values])

  const monthCount = manifest?.monthCount ?? 132
  const startYear = manifest?.start.year ?? 2014
  const layers = manifest?.layers ?? 30
  const size = (section?.stationCount ?? 0) * layers
  const hasClimatology = (manifest?.climatologyFrames ?? 0) === 12

  const month =
    monthIndex(url.month, startYear, monthCount) ??
    monthIndex(DEFAULT_MONTH, startYear, monthCount) ??
    0
  const onMonth = (m: number) => set({ month: monthKey(startYear, m) })
  const { playing, shownMonth, baseMonth, blend, goTo, toggle } = useMonthClock(
    {
      month,
      monthCount,
      monthMs: MONTH_MS,
      onChange: onMonth,
      // On arrival the months play, unless the link names one
      autoplay: ready && !url.month && !reducedMotion && !!values,
    }
  )

  // ------------------------------------------------------------- frames

  /** A whole file is usable only if it is the one for this section */
  const usable = (all: Float32Array | undefined) =>
    all && size > 0 && all.length === (monthCount + 12) * size ? all : null
  const tracer = usable(values)
  const rawAlong = usable(flowValues)
  const along = useMemo(
    () =>
      rawAlong && section
        ? smoothAlongLine(rawAlong, section.stationCount, layers)
        : null,
    [rawAlong, section, layers]
  )

  // The same array is handed to the plot each time a month is shown, so it
  // knows what is already on the GPU.
  const frames = useMemo(
    () => frameCache(size, monthCount, hasClimatology),
    [size, monthCount, hasClimatology]
  )

  const next = playing && baseMonth + 1 < monthCount ? baseMonth + 1 : null
  const field = frames(tracer, baseMonth, mode)
  const fieldNext = next !== null ? frames(tracer, next, mode) : null
  // The flow drawn is the one that goes with the colours: that month's, or
  // the average month's. (A "difference in flow" has no direction to hatch.)
  const flowMode: Mode = mode === "average" ? "average" : "month"
  const flow = frames(along, baseMonth, flowMode)
  const flowNext = next !== null ? frames(along, next, flowMode) : null

  const config = VARIABLES.find((v) => v.id === variable) ?? VARIABLES[0]
  const info = manifest?.variables[variable]
  const system = useUnitSystem()
  // The difference from the average month is a difference in degrees too
  const unit = shownUnit(info?.units ?? "", system, mode === "anomaly")
  const depthUnit = shownUnit("m", system)
  const speedUnit = shownUnit("cm/s", system)
  const range = section?.ranges[variable]
  const anomalyRange = section?.anomalyRanges[variable]
  const scale = useMemo(
    () =>
      mode === "anomaly"
        ? makeColorScale(divergingBlueRed(), [
            -(anomalyRange ?? 1),
            anomalyRange ?? 1,
          ])
        : makeColorScale(sequential(config.ramp), [
            range?.[0] ?? 0,
            range?.[1] ?? 1,
          ]),
    [mode, anomalyRange, config.ramp, range]
  )
  const format = (v: number) =>
    mode === "anomaly"
      ? `${signed(unit.toShown(v), config.digits + 1)} ${unit.name}`
      : unit.text(v, config.digits + 1)

  const stretch = !!section && Math.max(...section.seabed) > STRETCH_BELOW_M

  // ------------------------------------------------------------- series

  const times = useMemo(
    () =>
      Array.from({ length: monthCount }, (_, i) => Date.UTC(startYear, i, 15)),
    [monthCount, startYear]
  )
  /** Average over the whole section, month by month, for the time strip */
  const series = useMemo(() => {
    if (!tracer || !section || !depths || depths.length !== size)
      return undefined
    const means = frameMeans(tracer, monthCount + 12, section, depths, layers)
    return Float32Array.from({ length: monthCount }, (_, m) => {
      const normal = means[monthCount + (m % 12)]
      return mode === "month"
        ? means[m]
        : mode === "average"
          ? normal
          : means[m] - normal
    })
  }, [tracer, section, depths, size, monthCount, layers, mode])

  // ------------------------------------------------------------- hover

  // Kept with its line (a station index means nothing on another one) and
  // with where the pointer is, the plot or the map
  const [hovered, setHovered] = useState<
    (SectionHover & { on: string; from: "plot" | "map" }) | null
  >(null)
  const setHover = (h: SectionHover | null) =>
    setHovered(h && sectionId ? { ...h, on: sectionId, from: "plot" } : null)
  const onHoverStation = (station: number | null) =>
    setHovered((now) =>
      station !== null && sectionId
        ? { station, layer: null, on: sectionId, from: "map" }
        : // The map reports "nothing here" a moment after the pointer has
          // left it; that must not wipe out what the plot has since set
          now?.from === "map"
          ? null
          : now
    )
  const hover = hovered && hovered.on === sectionId ? hovered : null

  const shown = frames(tracer, shownMonth, mode)
  const shownFlow = frames(along, shownMonth, flowMode)
  const at =
    hover && section && hover.station < section.stationCount ? hover : null
  const cell = at && at.layer !== null ? at.station * layers + at.layer : null
  const hoverValue = cell !== null && shown ? shown[cell] : null
  const hoverFlow = cell !== null && shownFlow ? shownFlow[cell] : null
  const hoverDepth = cell !== null && depths ? depths[cell] : null

  const when =
    mode === "average"
      ? `an average ${MONTH_NAMES[shownMonth % 12]}`
      : monthLabel(startYear, shownMonth)
  const title =
    mode === "month"
      ? monthLabel(startYear, shownMonth)
      : mode === "average"
        ? `Average ${MONTH_NAMES[shownMonth % 12]}, ${startYear}–${startYear + Math.ceil(monthCount / 12) - 1}`
        : `${monthLabel(startYear, shownMonth)} minus an average ${MONTH_NAMES[shownMonth % 12]}`

  const missing = manifestError
  const isLoading = !missing && !valuesError && (!field || !depths)

  // ------------------------------------------------------------- panels

  // Which line: on the map, where the lines are. The map draws the card
  // (it is a land panel: see SectionMap)
  const chooser = (
    // As wide as the longest line's name, so not the fixed-width MapLegend
    <div className="max-w-full" data-testid="section-chooser">
      <div className="mb-1 text-xs font-semibold">Section line</div>
      <div className="flex">
        <Select
          value={section?.id ?? ""}
          onValueChange={(id) => set({ section: id })}
        >
          <SelectTrigger
            aria-label="Section line"
            className="max-w-full min-w-0 [&>span]:truncate"
          />
          <SelectContent>
            {manifest?.sections.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  )

  // The one row of time controls, at the bottom of the map as on the other
  // explorers and directly above the section it moves
  const dock = (
    <TimeDock
      label={
        <Skeleton loading={isLoading}>
          {mode === "average"
            ? MONTH_NAMES[shownMonth % 12]
            : monthLabel(startYear, shownMonth)}
        </Skeleton>
      }
      status={
        mode === "average"
          ? `Average, ${startYear}–${startYear + Math.ceil(monthCount / 12) - 1}`
          : mode === "anomaly"
            ? "Minus the average"
            : null
      }
      playing={playing}
      onTogglePlay={toggle}
      onStep={(d) => goTo(shownMonth + d)}
      unit="month"
    >
      <TimelineStrip
        times={times}
        values={series}
        selectedIndex={shownMonth}
        onSelectIndex={goTo}
        baseline={mode === "anomaly" ? 0 : undefined}
        label={`Month, with the average ${info?.label.toLowerCase() ?? "value"} of the whole section`}
        formatValue={format}
        formatTime={formatMonthTime}
      />
    </TimeDock>
  )

  // What the section shows and its colour bar: one row between the map and
  // the section. (The map ends 20px below its box: the box counts the
  // longitude axis above the map, the map's own height does not.)
  const options = (
    <div
      className="not-prose mt-8 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs md:mt-2"
      data-testid="section-options"
    >
      <ToggleGroup
        value={variable}
        aria-label="Variable"
        onValueChange={(v) => set({ variable: v as Tracer })}
      >
        {VARIABLES.map((v) => (
          <ToggleGroupItem
            key={v.id}
            value={v.id}
            title={manifest?.variables[v.id].label}
          >
            {v.short}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <ToggleGroup
        value={mode}
        aria-label="What to show"
        onValueChange={(v) => set({ mode: v as Mode })}
      >
        <ToggleGroupItem
          value="month"
          title="The monthly mean for this month of this year"
        >
          This month
        </ToggleGroupItem>
        <ToggleGroupItem
          value="average"
          title="The mean of this calendar month over all the years"
          disabled={!!manifest && !hasClimatology}
        >
          Average
        </ToggleGroupItem>
        <ToggleGroupItem
          value="anomaly"
          title="This month minus the average for its calendar month"
          disabled={!!manifest && !hasClimatology}
        >
          Difference
        </ToggleGroupItem>
      </ToggleGroup>
      <label
        className="flex cursor-pointer items-center gap-1.5"
        title={`Hatch the water whose monthly mean flow is toward the ocean, faster than ${wordedMeasure(1, "cm/s", system)}`}
        data-testid="flow-key"
      >
        <input
          type="checkbox"
          checked={showFlow}
          onChange={(e) => set({ flow: e.target.checked ? "on" : "off" })}
        />
        <span
          aria-hidden
          className="inline-block h-3 w-5 shrink-0 rounded-[2px] outline outline-1 outline-foreground/60"
          style={{
            background: `repeating-linear-gradient(135deg, ${scale.interpolate(0.55)} 0 4px, #fff 4px 5px)`,
          }}
        />
        Flow toward the ocean
      </label>
      <div
        className="ml-auto flex items-start gap-2"
        data-testid="section-legend"
      >
        <span className="font-semibold">{info?.label ?? "Loading…"}</span>
        <ColorLegend
          className="w-44!"
          scale={scale}
          unit={unit}
          format={(v, digits) =>
            mode === "anomaly"
              ? signed(v, digits ?? 1)
              : v.toFixed(digits ?? (v % 1 ? 1 : 0))
          }
          marker={hoverValue}
        />
      </div>
    </div>
  )

  const readout =
    at && section ? (
      <>
        {hoverValue !== null && hoverDepth !== null && (
          <>
            <strong>{format(hoverValue)}</strong>
            {mode === "anomaly" ? " from average" : ""}
            <br />
            {hoverFlow !== null && (
              <>
                Flow{" "}
                {Math.abs(hoverFlow) < STILL ? (
                  `under ${wordedMeasure(1, "cm/s", system)}`
                ) : (
                  <>
                    {speedUnit.text(Math.abs(hoverFlow) * 100, 0)}{" "}
                    {hoverFlow < 0 ? "toward the ocean" : "away from the ocean"}
                  </>
                )}
                <br />
              </>
            )}
            {depthUnit.text(hoverDepth, hoverDepth < 10 ? 1 : 0)} down, {when}
            <br />
          </>
        )}
        <span className="opacity-75">
          {shownUnit("km", system).text(section.km[at.station], 0)} along
          {(() => {
            const place = placeNear(section.places, section.km[at.station], 6)
            return place ? ` (${place})` : ""
          })()}
          , sea floor {depthUnit.text(section.seabed[at.station], 0)}
        </span>
      </>
    ) : null

  // The model against the casts made near the line
  const measured = useModelCheck(true)
  const lineCells = useMemo(
    () =>
      measured && section
        ? measured.cells.filter((c) =>
            section.lat.some(
              (lat, i) =>
                Math.hypot(
                  c.lat - lat,
                  (c.lng - section.lon[i]) * Math.cos((lat * Math.PI) / 180)
                ) *
                  111 <=
                NEAR_LINE_KM
            )
          )
        : null,
    [measured, section]
  )

  const plot = (
    <div className="not-prose relative mt-1">
      <SectionPlot
        km={section?.km ?? []}
        seabed={section?.seabed ?? []}
        depths={depths && depths.length === size ? depths : null}
        layers={layers}
        values={field}
        valuesNext={fieldNext}
        blend={blend}
        flow={flow}
        flowNext={flowNext}
        flowThreshold={STILL}
        scale={scale}
        places={section?.places ?? []}
        stretch={stretch}
        hover={at}
        onHover={setHover}
        readout={readout}
        height={240}
        label={
          section
            ? `${info?.label ?? ""} against depth along ${section.label}, from ${section.from} to ${section.to}, ${title}`
            : "Section"
        }
      />
      {(isLoading || missing || valuesError) && (
        <p
          className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs"
          data-testid="section-status"
        >
          <span className="rounded bg-background px-2 py-1">
            {missing
              ? "No section data to draw."
              : valuesError
                ? `The ${info?.label.toLowerCase() ?? "data"} for this line could not be loaded.`
                : "Loading the section…"}
          </span>
        </p>
      )}
      <ModelCheckNote
        check={measured}
        cells={lineCells}
        spec={{
          question: {
            field: variable,
            band: "column",
            month: (shownMonth % 12) + 1,
          },
          note: `All depths together, within ${wordedMeasure(10, "km", system)} of this line.`,
        }}
      />
    </div>
  )

  const camera = useStartCamera(ready, url.camera, NARROW_CAMERA, wideCamera)

  return (
    <>
      {(missing || valuesError) && (
        <DataNotice>
          {missing ? (
            <>
              <strong>The section data isn&rsquo;t available.</strong> The files
              for this page (sections/manifest.json and the values along each
              line) could not be loaded; they may not have been published yet.
              The map and the explanation below still work.
            </>
          ) : (
            <>
              The {info?.label.toLowerCase()} along this line could not be
              loaded. The other variables and lines may still work.
            </>
          )}
        </DataNotice>
      )}
      <ExplorerLayout
        about={about}
        map={
          // The map takes what the section and its options leave of the window
          <div className="flex h-full flex-col">
            <div className="min-h-0 flex-1">
              {camera ? (
                <SectionMap
                  initialCamera={camera.initial}
                  sections={manifest?.sections ?? []}
                  selectedId={section?.id ?? null}
                  onSelect={(id) => set({ section: id })}
                  station={at?.station ?? null}
                  onHoverStation={onHoverStation}
                  onCameraChange={(at) => record({ camera: camera.toLink(at) })}
                  legend={chooser}
                  controls={dock}
                />
              ) : (
                <ClientMapViewLoadingSkeleton />
              )}
            </div>
            <div className="md:px-3 md:pb-1">
              {options}
              {plot}
            </div>
          </div>
        }
      >
        {children}
      </ExplorerLayout>
    </>
  )
}
