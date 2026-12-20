"use client"

import { ReactNode, useCallback, useEffect, useMemo, useState } from "react"
import dynamic from "next/dynamic"
import { Select, Skeleton } from "@radix-ui/themes"
import { FaChevronLeft, FaChevronRight, FaPause, FaPlay } from "react-icons/fa"

import {
  divergingBlueRed,
  makeColorScale,
  sequential,
  type SequentialName,
} from "@/lib/ocean/colormap"
import { fetchSectionValues } from "@/lib/ocean/fetchers"
import { frameMeans, placeNear, smoothAlongLine } from "@/lib/ocean/sections"
import type { SectionsManifest, SectionVariable } from "@/lib/ocean/types"
import { mapCamera, oneOf, text, useUrlState } from "@/lib/url-state"
import ColorLegend from "@/components/charts/color-legend"
import SectionPlot, { type SectionHover } from "@/components/charts/section-plot"
import TimelineStrip from "@/components/charts/timeline-strip"
import { ClientMapViewLoadingSkeleton } from "@/components/map/client-map-view"

import PanelButton from "../_shared/PanelButton"
import { useMonthClock } from "../_shared/useMonthClock"
import { monthLabel, signed, useOcean } from "../_shared/useOcean"
import BiasNote from "../hypoxia/BiasNote"
import { monthIndex, monthKey } from "../hypoxia/months"
import { MAP_HEIGHT } from "./mapHeight"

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
  /** depth axis; "auto" stretches it only where the sea floor is very deep */
  depth: oneOf("z", ["auto", "even", "stretched"] as const, "auto"),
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
/** Sea floors deeper than this get the stretched depth axis by default */
const STRETCH_BELOW_M = 400
const MONTH_NAMES = Array.from({ length: 12 }, (_, m) =>
  new Date(Date.UTC(2001, m, 1)).toLocaleDateString("en-US", {
    month: "long",
    timeZone: "UTC",
  })
)

/**
 * Where to put the camera so the lines sit in the part of the map the
 * docked panel leaves free: all three lines, centred above the panel.
 */
function defaultCamera(): number[] {
  const zoom = 7
  const phone = window.innerWidth < 640
  const mapHeight = phone
    ? MAP_HEIGHT.phone
    : Math.max(window.innerHeight * MAP_HEIGHT.windowShare, MAP_HEIGHT.min)
  // the panel and the attribution line above it, measured
  const dock = Math.min(phone ? 705 : 520, mapHeight - 200)
  // pixels per degree of latitude near 47.5 N at this zoom; the lines run
  // from 46.5 to 48.5 N
  const pxPerDegree = ((256 * 2 ** zoom) / 360) * 1.48
  return [47.5 - dock / 2 / pxPerDegree, -123.65, zoom]
}

export default function SectionsExplorer({ children }: { children: ReactNode }) {
  const { values: url, set, record, ready } = useUrlState(URL_STATE)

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
    section && showFlow ? ["ocean", "section-values", section.id, "along"] : null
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
  const onMonth = useCallback(
    (m: number) => set({ month: monthKey(startYear, m) }),
    [set, startYear]
  )
  const { playing, shownMonth, baseMonth, blend, goTo, toggle } = useMonthClock(
    { month, monthCount, monthMs: MONTH_MS, onChange: onMonth }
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
  const frames = useMemo(() => {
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
  }, [size, monthCount, hasClimatology])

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
  const units = info?.units ?? ""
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
    // the range's two numbers, not the array's identity
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [mode, anomalyRange, config.ramp, range?.[0], range?.[1]]
  )
  const format = useCallback(
    (v: number) =>
      mode === "anomaly"
        ? `${signed(v, config.digits + 1)} ${units}`
        : `${v.toFixed(config.digits + 1)} ${units}`,
    [mode, config.digits, units]
  )

  const stretch =
    url.depth === "auto"
      ? !!section && Math.max(...section.seabed) > STRETCH_BELOW_M
      : url.depth === "stretched"

  // ------------------------------------------------------------- series

  const times = useMemo(
    () =>
      Array.from({ length: monthCount }, (_, i) => Date.UTC(startYear, i, 15)),
    [monthCount, startYear]
  )
  /** Average over the whole section, month by month, for the time strip */
  const series = useMemo(() => {
    if (!tracer || !section || !depths || depths.length !== size) return undefined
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
  const setHover = useCallback(
    (h: SectionHover | null) =>
      setHovered(h && sectionId ? { ...h, on: sectionId, from: "plot" } : null),
    [sectionId]
  )
  const onHoverStation = useCallback(
    (station: number | null) =>
      setHovered((now) =>
        station !== null && sectionId
          ? { station, layer: null, on: sectionId, from: "map" }
          : // The map reports "nothing here" a moment after the pointer has
            // left it; that must not wipe out what the plot has since set
            now?.from === "map"
            ? null
            : now
      ),
    [sectionId]
  )
  const hover = hovered && hovered.on === sectionId ? hovered : null

  const shown = frames(tracer, shownMonth, mode)
  const shownFlow = frames(along, shownMonth, flowMode)
  const at = hover && section && hover.station < section.stationCount ? hover : null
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

  // The colour bar sits in the panel with the section it explains, not over
  // the map, whose free part is small
  const legend = useMemo(
    () => (
      <div
        className="flex flex-wrap items-start justify-end gap-x-4 gap-y-1 text-xs"
        data-testid="section-legend"
      >
        <div className="flex items-start gap-2">
          <span className="font-semibold">
            {info?.label ?? "Loading…"}
            {mode === "anomaly" ? ", difference from average" : ""}
          </span>
          <ColorLegend
            className="w-40!"
            scale={scale}
            units={units}
            format={(v) =>
              mode === "anomaly" ? signed(v, 1) : v.toFixed(v % 1 ? 1 : 0)
            }
            marker={hoverValue}
          />
        </div>
        {showFlow && (
          <div
            className="flex max-w-[15rem] items-start gap-1.5 text-[11px] leading-snug"
            data-testid="flow-key"
          >
            <span
              aria-hidden
              className="mt-0.5 inline-block h-3 w-5 shrink-0 rounded-[2px] outline outline-1 outline-white/60"
              style={{
                background: `repeating-linear-gradient(135deg, ${scale.interpolate(0.55)} 0 4px, #fff 4px 5px)`,
              }}
            />
            Hatched: mean flow toward the ocean, faster than 1 cm/s
          </div>
        )}
        {variable === "oxygen" && (
          <div className="max-w-[13rem] [&>p]:mt-0">
            <BiasNote short />
          </div>
        )}
      </div>
    ),
    [info?.label, mode, scale, units, hoverValue, showFlow, variable]
  )

  const pressed = "bg-white! font-semibold text-black! hover:bg-white!"
  const controls = (
    <div className="dark">
      <div
        className="flex flex-col gap-2 border bg-background p-3 text-foreground"
        onPointerMove={(e) => e.stopPropagation()}
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Select.Root
            value={section?.id ?? ""}
            onValueChange={(id) => set({ section: id })}
            size="1"
          >
            <Select.Trigger aria-label="Section line" />
            <Select.Content>
              {manifest?.sections.map((s) => (
                <Select.Item key={s.id} value={s.id}>
                  {s.label}
                </Select.Item>
              ))}
            </Select.Content>
          </Select.Root>
          <div role="group" aria-label="Variable" className="flex gap-1">
            {VARIABLES.map((v) => (
              <PanelButton
                key={v.id}
                aria-pressed={v.id === variable}
                title={manifest?.variables[v.id].label}
                onClick={() => set({ variable: v.id })}
                className={v.id === variable ? pressed : ""}
              >
                {v.short}
              </PanelButton>
            ))}
          </div>
          <div role="group" aria-label="What to show" className="flex gap-1">
            {(
              [
                ["month", "This month"],
                ["average", `Average ${MONTH_NAMES[shownMonth % 12].slice(0, 3)}`],
                ["anomaly", "Difference"],
              ] as const
            ).map(([id, name]) => (
              <PanelButton
                key={id}
                aria-pressed={id === mode}
                title={
                  id === "month"
                    ? "The monthly mean for this month of this year"
                    : id === "average"
                      ? "The mean of this calendar month over all the years"
                      : "This month minus the average for its calendar month"
                }
                disabled={id !== "month" && !!manifest && !hasClimatology}
                onClick={() => set({ mode: id })}
                className={id === mode ? pressed : ""}
              >
                {name}
              </PanelButton>
            ))}
          </div>
          <div className="flex gap-1">
            <PanelButton
              aria-pressed={showFlow}
              title="Hatch the water whose monthly mean flow is toward the ocean"
              onClick={() => set({ flow: showFlow ? "off" : "on" })}
              className={showFlow ? pressed : ""}
            >
              Flow
            </PanelButton>
            <PanelButton
              aria-pressed={stretch}
              title="Stretch the depth axis near the surface (square-root scale)"
              onClick={() => set({ depth: stretch ? "even" : "stretched" })}
              className={stretch ? pressed : ""}
            >
              Stretch depth
            </PanelButton>
          </div>
          <div className="ml-auto flex items-center gap-1">
            <PanelButton
              aria-label="Previous month"
              onClick={() => goTo(shownMonth - 1)}
            >
              <FaChevronLeft />
            </PanelButton>
            <PanelButton
              aria-label={playing ? "Pause" : "Play through the months"}
              onClick={toggle}
            >
              {playing ? <FaPause /> : <FaPlay />}
            </PanelButton>
            <PanelButton
              aria-label="Next month"
              onClick={() => goTo(shownMonth + 1)}
            >
              <FaChevronRight />
            </PanelButton>
          </div>
        </div>

        <div className="relative">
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
            height={220}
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
              <span className="rounded bg-black/60 px-2 py-1">
                {missing
                  ? "No section data to draw."
                  : valuesError
                    ? `The ${info?.label.toLowerCase() ?? "data"} for this line could not be loaded.`
                    : "Loading the section…"}
              </span>
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
          <Skeleton loading={isLoading}>
            <strong className="text-sm" data-testid="month-label">
              {title}
            </strong>
          </Skeleton>
          {legend}
        </div>
        <TimelineStrip
          times={times}
          values={series}
          selectedIndex={shownMonth}
          onSelectIndex={goTo}
          baseline={mode === "anomaly" ? 0 : undefined}
          label={`Month, with the average ${info?.label.toLowerCase() ?? "value"} of the whole section`}
          formatValue={format}
          formatTime={(t) => {
            const d = new Date(t)
            return monthLabel(d.getUTCFullYear(), d.getUTCMonth())
          }}
        />
        <p className="min-h-[2.6em] text-xs tabular-nums" data-testid="readout">
          {at && section ? (
            <>
              {Math.round(section.km[at.station])} km along
              {(() => {
                const place = placeNear(section.places, section.km[at.station], 6)
                return place ? ` (${place})` : ""
              })()}
              {hoverValue !== null && hoverDepth !== null ? (
                <>
                  , {hoverDepth < 10 ? hoverDepth.toFixed(1) : Math.round(hoverDepth)}{" "}
                  m down: <strong>{format(hoverValue)}</strong>
                  {mode === "anomaly" ? " from average" : ""} in {when}
                  {hoverFlow !== null && (
                    <>
                      ; mean flow{" "}
                      {Math.abs(hoverFlow) < STILL ? (
                        "less than 1 cm/s either way"
                      ) : (
                        <>
                          {(Math.abs(hoverFlow) * 100).toFixed(0)} cm/s{" "}
                          {hoverFlow < 0 ? "toward the ocean" : "away from the ocean"}
                        </>
                      )}
                    </>
                  )}
                  . Sea floor {Math.round(section.seabed[at.station])} m down.
                </>
              ) : (
                <>: the sea floor is {Math.round(section.seabed[at.station])} m down.</>
              )}
              {variable === "oxygen" && hoverValue !== null && (
                <> Caution: the model&rsquo;s deep oxygen is sometimes biased low.</>
              )}
            </>
          ) : (
            <>
              Line on the strip: the average over the whole section. Hover over
              the section, or along the orange line on the map, to read values.
            </>
          )}
        </p>
      </div>
    </div>
  )

  // The camera in the link is only read when the map is created
  const cameras = useMemo(() => {
    if (!ready) return null
    const home = defaultCamera()
    return { home, initial: url.camera ?? home }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready])

  return (
    <>
      {(missing || valuesError) && (
        <p
          role="alert"
          data-testid="data-missing"
          className="not-prose mb-2 rounded border border-amber-600/50 bg-amber-50 px-3 py-2 text-sm text-[#4a3b12] dark:border-amber-400/40 dark:bg-amber-950/40 dark:text-amber-100"
        >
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
        </p>
      )}
      {cameras ? (
        <SectionMap
          initialCamera={cameras.initial}
          sections={manifest?.sections ?? []}
          selectedId={section?.id ?? null}
          onSelect={(id) => set({ section: id })}
          station={at?.station ?? null}
          onHoverStation={onHoverStation}
          onCameraChange={({ lat, lng, zoom }) => {
            const moved = [lat, lng, zoom].some(
              (v, i) => Math.abs(v - cameras.home[i]) > 1e-3
            )
            record({ camera: moved ? [lat, lng, zoom] : null })
          }}
          controls={controls}
        />
      ) : (
        <ClientMapViewLoadingSkeleton />
      )}
      <div className="mt-6">{children}</div>
    </>
  )
}
