"use client"

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { useTheme } from "next-themes"
import useSWR from "swr"

import { whenIdle } from "@/lib/idle"
import { makeColorScale } from "@/lib/ocean/colormap"
import {
  bearingFacing,
  leftToRight,
  type LinePoint,
} from "@/lib/ocean/draw-section"
import {
  bracket,
  cellValue,
  decodeFrame,
  fetchForecastGrid,
  fetchLatestForecast,
  interpolateAt,
  peekFrame,
  type ForecastManifest,
} from "@/lib/ocean/forecast"
import { mooringInView } from "@/lib/ocean/forecast-timeline"
import { cellIndex, formatLatLng, type Cell } from "@/lib/ocean/grid"
import { exaggerationAt } from "@/lib/ocean/height-surface"
import { hold } from "@/lib/ocean/held"
import { cellsIn, checkCells, type CheckResult } from "@/lib/ocean/model-check"
import { nights } from "@/lib/ocean/sun"
import type { Box } from "@/lib/ocean/types"
import { windAt, windText } from "@/lib/ocean/wind"
import { shownUnit, signedLevel } from "@/lib/units"
import { useUrlState } from "@/lib/url-state"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import ColorLegend from "@/components/charts/color-legend"
import HoverStrip from "@/components/charts/hover-strip"
import type { SectionHover } from "@/components/charts/section-plot"
import TideLine from "@/components/charts/tide-line"
import TimeSeriesChart, {
  type ChartSeries,
} from "@/components/charts/time-series-chart"
import TimelineStrip from "@/components/charts/timeline-strip"
import ClientFieldMap from "@/components/map/client-field-map"
import { ClientMapViewLoadingSkeleton } from "@/components/map/client-map-view"
import type { MapFocus } from "@/components/map/deck/deck-map"
import type { LandPanel } from "@/components/map/deck/land/land-overlay"
import {
  fillingCamera,
  useWideWindow,
} from "@/components/map/deck/land/map-frame"
import { useModelCheck } from "@/components/map/model-check"
import { useUnitSystem } from "@/components/settings/unit-system"

import DataNotice from "../_shared/DataNotice"
import ExplorerLayout, {
  EXPLORER_MAP_HEIGHT,
  type PageAbout,
} from "../_shared/ExplorerLayout"
import MapLegend from "../_shared/MapLegend"
import { checkSpec } from "../_shared/modelCheck"
import PanelButton from "../_shared/PanelButton"
import PinList from "../_shared/PinList"
import { PIN_COLOR_VARS, toMapPins, usePins } from "../_shared/pins"
import { placeRegions } from "../_shared/regionPlaces"
import TimeDock from "../_shared/TimeDock"
import { useReducedMotion } from "../_shared/useReducedMotion"
import { useStartCamera } from "../_shared/useStartCamera"
import {
  hourOf as hourOfSeries,
  useTideAndWind,
} from "../_shared/useTideAndWind"
import { playRange } from "./auto-range"
import {
  changeOfNote,
  tideSentence,
  trustSentence,
  windSentence,
} from "./briefing"
import { blurbsFor, seasonOf, summaryOf } from "./outlook-text"
import OutlookPanel from "./OutlookPanel"
import SectionDock, { SectionPrompt } from "./SectionDock"
import { FORECAST_URL_STATE } from "./url-state"
import { useForecastClock, useForecastFrames } from "./useForecastPlayback"
import { useOutlook, type OutlookTarget } from "./useOutlook"
import { useSection } from "./useSection"
import {
  defaultRange,
  sectionColourRange,
  FORECAST_VARIABLES,
  formatValue,
  levelLabel,
  variableById,
} from "./variables"

const HOUR_MS = 3_600_000
/**
 * The raised water stands on this much of the forecast's range below zero:
 * the range leaves out the lowest hundredth, which is the ebb in the far
 * south of Puget Sound
 */
const LOWEST_WATER = 1.3
/** How far the map tilts to face a cross-section: low, as it stands upright */
const SECTION_PITCH = 58
/**
 * On a phone the chart and the map are in one frame, which has to be taller,
 * and the legend covers this much of the map's top, px
 */
const NARROW_SECTION_HEIGHT = "min-h-[54rem] max-h-[54rem]"
const NARROW_LEGEND = 150
/** Where the whole coast opens on a phone */
const NARROW_CAMERA = [47.4, -123.4, 7.5]
const PACIFIC = "America/Los_Angeles"

/** Each region: where its map opens, where its nights are reckoned and the area charted with the pins */
const REGION_SETTINGS: Record<
  string,
  {
    short: string
    /** where the map opens; the whole coast opens where the other explorers do */
    camera?: number[]
    /** where sunrise and sunset are computed, for the night shading */
    sun: [number, number]
    area: string
    /** the moorings (moorings.json) in it, for the tide and wind */
    moorings: string[]
    /** those that speak for a small area, for a view of only that */
    localMoorings?: string[]
  }
> = {
  full: {
    short: "Whole coast",
    sun: [47.6, -122.34],
    area: "pugetsound",
    moorings: ["pugetsound", "westport", "willapa"],
    localMoorings: ["southsound"],
  },
  wgh: {
    short: "Willapa & Grays",
    camera: [46.72, -123.98, 9.6],
    sun: [46.71, -123.97],
    area: "willapa",
    moorings: ["wgh"],
  },
}

const pacific = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", { timeZone: PACIFIC, ...options })
const dayHourFormat = pacific({
  weekday: "short",
  month: "short",
  day: "numeric",
  hour: "numeric",
})
const longFormat = pacific({
  weekday: "long",
  month: "long",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
})
const weekdayFormat = pacific({ weekday: "short", day: "numeric" })
const dayNameFormat = pacific({ weekday: "long" })
/** How long the map rests before the outlook follows it */
const VIEW_SETTLE_MS = 500
/** How long it rests before the colours fit the view: as the cards move */
const COLOUR_SETTLE_MS = 180
const dockTime = pacific({ weekday: "short", hour: "numeric" })
const dockDate = pacific({ month: "short", day: "numeric" })
const hourOfDay = pacific({ hour: "numeric", hourCycle: "h23" })

/** "in 5 h", "2 h ago", "now" */
function relative(t: number, now: number) {
  const h = Math.round((t - now) / HOUR_MS)
  if (h === 0) return "Now"
  const d = Math.abs(h)
  const span = d >= 48 ? `${Math.round(d / 24)} days` : `${d} h`
  return h > 0 ? `In ${span}` : `${span} ago`
}

interface Shown {
  /** region/variable/level: a field is only held for the same one */
  key: string
  values: Float32Array
  valuesNext: Float32Array | null
}

export default function ForecastExplorer({
  children,
  about,
}: {
  children: ReactNode
  about: PageAbout
}) {
  const { resolvedTheme } = useTheme()
  const mapIsDark = resolvedTheme === "dark"
  const system = useUnitSystem()

  // What is shown is in the address, so a link can ask for it
  const {
    values: url,
    set,
    record,
    ready: urlRead,
  } = useUrlState(FORECAST_URL_STATE)

  const { data: latest, error: manifestError } = useSWR<ForecastManifest>(
    "forecast/latest",
    fetchLatestForecast,
    { revalidateOnFocus: false, refreshInterval: 30 * 60_000 }
  )
  // Nothing is fetched for the defaults before the address has been read
  const manifest = urlRead ? latest : undefined

  const regionId = url.region
  const region = manifest?.regions[regionId]
  const settings = REGION_SETTINGS[regionId] ?? REGION_SETTINGS.full
  const { data: grid } = useSWR(
    manifest ? ["forecast-grid", manifest.date, regionId] : null,
    () => fetchForecastGrid(manifest!, regionId)
  )

  // --------------------------------------------------------- cross-section
  // Its line is in the address; before it has both ends it is only drawn
  const [firstEnd, setFirstEnd] = useState<LinePoint | null>(null)
  const [isPlacing, setIsPlacing] = useState(false)
  const isWide = useWideWindow()
  const linePoints = url.section as LinePoint[]
  const hasSection = linePoints.length > 1
  const isDrawing = isPlacing && !hasSection

  // What there is to show in this region: variables in the page's order, and
  // the levels each has. The height of the water has no depths to cut through
  const variables = FORECAST_VARIABLES.filter(
    (v) =>
      (!region || region.series[v.id]) &&
      !(v.raised && (hasSection || isDrawing))
  )
  const variableId = url.variable
  const variable = variableById(
    variables.some((v) => v.id === variableId)
      ? variableId
      : (variables.find((v) => v.id === "salt")?.id ??
          variables[0]?.id ??
          "salt")
  )
  const unit = shownUnit(variable.units, system)
  const levels = region
    ? region.levels
        .filter((l) => region.series[variable.id]?.[l])
        .concat(
          // Sea level is at the surface only, and in no level list
          region.series[variable.id]?.surface &&
            !region.levels.includes("surface")
            ? ["surface"]
            : []
        )
    : ["surface"]
  const levelChoice = url.level
  const level = levels.includes(levelChoice)
    ? levelChoice
    : (levels[0] ?? "surface")
  const series = region?.series[variable.id]?.[level]
  const hours = series?.hours
  const encoding = manifest?.variables[variable.id]?.encoding

  const start = manifest ? Date.parse(manifest.start) : 0
  const lastHour = useMemo(() => {
    if (!region) return 72
    let last = 0
    for (const byLevel of Object.values(region.series))
      for (const s of Object.values(byLevel))
        last = Math.max(last, s.hours[s.hours.length - 1] ?? 0)
    return last
  }, [region])

  // The forecast opens at the present hour (or its start, if it is old)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(id)
  }, [])
  const nowHour = manifest ? (now - start) / HOUR_MS : 0
  const [hour, setHour] = useState<number | null>(null)
  // Hours count from the forecast's start, so a newer forecast (checked for
  // every half hour) opens at the present hour again
  const [hourOf, setHourOf] = useState<string | null>(null)
  if (manifest && hourOf !== manifest.date) {
    setHourOf(manifest.date)
    setHour(nowHour >= 0 && nowHour <= lastHour ? Math.floor(nowHour) : 0)
  }
  const shownHour = hour ?? 0
  const [playing, setPlaying] = useState(false)

  const sel = { region: regionId, variable: variable.id, level }
  const { loaded, failed } = useForecastFrames(
    // A cross-section has frames of its own
    hasSection ? undefined : manifest,
    sel,
    hours,
    shownHour
  )
  const section = useSection({
    manifest: hasSection ? manifest : undefined,
    region: regionId,
    grid,
    variable: variable.id,
    points: linePoints,
    fromHour: shownHour,
  })
  const slice = section.at(shownHour)
  const [sectionHover, setSectionHover] = useState<SectionHover | null>(null)

  // The two frames around the hour on the map, decoded, or null while they load
  const framesAt = (h: number) => {
    if (!manifest || !hours) return null
    const { step, next, blend } = bracket(hours, h)
    const a = peekFrame(manifest, { ...sel, step })
    const b = blend > 0 ? peekFrame(manifest, { ...sel, step: next }) : null
    if (!(a instanceof Uint8Array) || (blend > 0 && !(b instanceof Uint8Array)))
      return null
    return { a, b: b instanceof Uint8Array ? b : null, blend }
  }
  const ready = (h: number) =>
    hasSection ? section.at(h) !== null : framesAt(h) !== null
  const current = framesAt(shownHour)
  const selKey = `${regionId}/${variable.id}/${level}`
  const fresh: Shown | null =
    current && encoding
      ? {
          key: selKey,
          values: decodeFrame(current.a, encoding),
          valuesNext: current.b ? decodeFrame(current.b, encoding) : null,
        }
      : null
  // While the next frames load, the last ones stay on the map. Not those of
  // another region (another grid) or variable (other colours).
  const [held, setHeld] = useState<Shown | null>(null)
  if (
    fresh &&
    (fresh.values !== held?.values || fresh.valuesNext !== held?.valuesNext)
  ) {
    setHeld(fresh)
  }
  const shown = fresh ?? (held?.key === selKey ? held : null)
  const blend = current?.blend ?? 0
  const isLoading = hasSection
    ? !slice && !section.failed && !section.isDry
    : !current && !failed

  const { waiting } = useForecastClock({
    playing,
    hour: shownHour,
    setHour,
    lastHour,
    ready,
  })

  // The hours play when the page opens
  const reducedMotion = useReducedMotion()
  const autoplayed = useRef(false)
  useEffect(() => {
    if (autoplayed.current || !(shown || slice) || reducedMotion) return
    autoplayed.current = true
    setPlaying(true)
  }, [shown, slice, reducedMotion])

  // The colours fit the water in view, over every hour that plays, once the
  // map has come to rest; aragonite keeps 0-2, so that corrosive water (below
  // 1) always has the same colours
  const title = hasSection
    ? `Cross-section: ${variable.label.toLowerCase()}`
    : variable.raised
      ? variable.label
      : `${levelLabel(level, system)} ${variable.label.toLowerCase()}`
  const hasFixedRange = variable.id === "ARAG" || !!variable.raised
  const [colourView, setColourView] = useState<Box | null>(null)
  const framesIn = loaded === 0 ? 0 : loaded < (hours?.length ?? 0) ? 1 : 2
  // Counted when the browser is idle, never while it draws a frame
  const [fitted, setFitted] = useState<{
    key: string
    range: [number, number] | null
  } | null>(null)
  useEffect(() => {
    if (!manifest || !hours || !grid || !encoding || !colourView) return
    if (hasFixedRange || framesIn === 0) return
    return whenIdle(() => {
      const frames = hours
        .map((_, step) => peekFrame(manifest, { ...sel, step }))
        .filter((b): b is Uint8Array => b instanceof Uint8Array)
      setFitted({
        key: selKey,
        range: playRange(frames, encoding, grid, colourView),
      })
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- recounted when the frames are first in, and all in
  }, [manifest, hours, grid, encoding, colourView, selKey, framesIn])
  const range = hasSection
    ? sectionColourRange(variable, section.range, series?.range)
    : (!hasFixedRange && fitted?.key === selKey && fitted.range) ||
      defaultRange(variable, series?.range)
  const scale = useMemo(
    () => makeColorScale(variable.ramp(), range, variable.transform),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the range's values, not its identity
    [variable, range[0], range[1]]
  )

  const valueAtCell = useCallback(
    (cell: Cell) => {
      if (!grid || !shown) return NaN
      const i = cellIndex(grid, cell)
      const a = shown.values[i]
      const b = shown.valuesNext?.[i]
      return b === undefined || blend === 0 ? a : a + (b - a) * blend
    },
    [grid, shown, blend]
  )
  const hasData = useCallback(
    (cell: Cell) =>
      !!grid &&
      !!shown &&
      shown.values[cellIndex(grid, cell)] ===
        shown.values[cellIndex(grid, cell)],
    [grid, shown]
  )
  const { pins, move, remove, hover, onHover, pinAt } = usePins(grid, hasData, {
    isReady: urlRead && !!grid && !!shown,
    pins: url.pins,
    record,
  })

  // ---------------------------------------------------------------- outlook
  // The water the words describe: what is on screen, or a pin (the newest
  // one, when one is dropped)
  const [viewBox, setViewBox] = useState<Box | null>(null)
  const settleRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const colourRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const followView = (view: Box) => {
    if (settleRef.current) clearTimeout(settleRef.current)
    settleRef.current = setTimeout(() => setViewBox(view), VIEW_SETTLE_MS)
    if (colourRef.current) clearTimeout(colourRef.current)
    colourRef.current = setTimeout(() => setColourView(view), COLOUR_SETTLE_MS)
  }
  useEffect(
    () => () => {
      if (settleRef.current) clearTimeout(settleRef.current)
      if (colourRef.current) clearTimeout(colourRef.current)
    },
    []
  )
  const [chosenTarget, setChosenTarget] = useState("view")
  const [pinCount, setPinCount] = useState(0)
  if (pins.length !== pinCount) {
    setPinCount(pins.length)
    if (pins.length > pinCount)
      setChosenTarget(`pin-${pins[pins.length - 1].id}`)
  }
  const targetPin = pins.find((p) => `pin-${p.id}` === chosenTarget)
  const outlookTarget: OutlookTarget | null = targetPin
    ? {
        kind: "pin",
        id: targetPin.id,
        slot: targetPin.slot,
        lat: targetPin.lat,
        lng: targetPin.lng,
      }
    : viewBox
      ? { kind: "view", box: viewBox }
      : null
  const outlookState = useOutlook(manifest, outlookTarget)

  // Changing region starts the pins again: they belong to a grid
  const changeRegion = (id: string) => {
    const next = FORECAST_URL_STATE.region.parse(id)
    if (!next || next === regionId) return
    for (const p of pins) remove(p.id)
    // Each region's map opens where that region is
    set({ region: next, camera: null, pins: [], section: [] })
  }

  // Where the camera went to face the line: once, when the line is placed (or
  // the page opens with one), not as it is dragged
  const [facing, setFacing] = useState<MapFocus | null>(null)
  const face = (points: LinePoint[]) => {
    const lats = points.map(([lat]) => lat)
    const lngs = points.map(([, lng]) => lng)
    setFacing({
      key: JSON.stringify(points),
      bounds: {
        south: Math.min(...lats),
        north: Math.max(...lats),
        west: Math.min(...lngs),
        east: Math.max(...lngs),
      },
      points: points.map(([lat, lng]) => [lng, lat]),
      pitch: SECTION_PITCH,
      coveredTop: isWide ? 0 : NARROW_LEGEND,
      bearing: bearingFacing(points),
    })
  }
  if (hasSection && !facing) face(linePoints)
  if (!hasSection && facing) setFacing(null)

  const placeEnd = ({ lat, lng }: { lat: number; lng: number }) => {
    if (!firstEnd) return setFirstEnd([lat, lng])
    if (firstEnd[0] === lat && firstEnd[1] === lng) return
    setFirstEnd(null)
    set({ section: leftToRight([firstEnd, [lat, lng]]) })
  }
  const startSection = () => {
    set({ section: [] })
    setSectionHover(null)
    setFirstEnd(null)
    setIsPlacing(true)
  }
  const endSection = () => {
    set({ section: [] })
    setSectionHover(null)
    setFirstEnd(null)
    setIsPlacing(false)
  }
  const isCancellable = isDrawing
  useEffect(() => {
    if (!isCancellable) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return
      setFirstEnd(null)
      setIsPlacing(false)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [isCancellable])

  const hoverValue = hover?.cell ? valueAtCell(hover.cell) : null
  const hoverKnown = hoverValue !== null && hoverValue === hoverValue

  // ---------------------------------------------------------------- time
  const times = useMemo(
    () =>
      Array.from(
        { length: Math.round(lastHour) + 1 },
        (_, h) => start + h * HOUR_MS
      ),
    [lastHour, start]
  )
  const ticks = useMemo(
    () =>
      times
        .filter((t) => Number(hourOfDay.format(t)) === 0)
        .map((t) => ({ time: t, label: weekdayFormat.format(t) })),
    [times]
  )
  const nightBands = useMemo(
    () =>
      times.length > 1
        ? nights(times[0], times[times.length - 1], ...settings.sun)
        : [],
    [times, settings.sun]
  )
  const shownTime = start + shownHour * HOUR_MS

  const setHourClamped = (h: number) =>
    setHour(Math.min(lastHour, Math.max(0, h)))
  const step = (delta: number) => {
    setPlaying(false)
    setHourClamped(Math.round(shownHour) + delta)
  }

  // -------------------------------------------------------- tide and wind
  // At the region's mooring nearest the middle of the map. The sea level is
  // the whole water's; the wind says nothing of the water under the surface
  const tideAndWind = useTideAndWind(manifest ? start : null)
  const mooringsOf = (ids: string[] = []) =>
    ids.flatMap((id) => tideAndWind?.moorings[id] ?? [])
  const mooring = mooringInView(
    mooringsOf(settings.moorings),
    mooringsOf(settings.localMoorings),
    viewBox
  )
  const showWind = level === "surface"
  const tideHour = tideAndWind ? hourOfSeries(tideAndWind, shownTime) : 0
  const mapWind =
    mooring && showWind
      ? { mooring, wind: windAt(mooring.wind, tideHour) }
      : null

  // ---------------------------------------------------------------- pins
  // Read from the frames in memory; filled in as they arrive (`loaded`)
  const pinSeries = useMemo(() => {
    if (!manifest || !hours || !grid || !encoding) return []
    return pins.map((p) => {
      const i = cellIndex(grid, p)
      return hours.map((_, step) => {
        const b = peekFrame(manifest, { ...sel, step })
        return b instanceof Uint8Array ? cellValue(b, encoding, i) : NaN
      })
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `loaded` changes as frames arrive
  }, [
    manifest,
    hours,
    grid,
    encoding,
    pins,
    loaded,
    regionId,
    variable.id,
    level,
  ])

  const areaId = settings.area
  const areaLabel = grid?.regions.find((r) => r.id === areaId)?.label ?? "Area"
  const chartTimes = useMemo(
    () => (hours ?? []).map((h) => start + h * HOUR_MS),
    [hours, start]
  )
  const chartSeries: ChartSeries[] = [
    ...(series?.regions[areaId]
      ? [
          {
            id: "area",
            label: `${areaLabel} average`,
            color: "var(--area-line)",
            values: series.regions[areaId].map((v) => v ?? NaN),
            dashed: true,
          },
        ]
      : []),
    ...pins.map((p, i) => ({
      id: `pin-${p.id}`,
      label: `Pin ${p.slot + 1}`,
      color: `var(--pin-${p.slot})`,
      values: pinSeries[i] ?? [],
    })),
  ]

  const [chartHome, setChartHome] = useState<HTMLElement | null>(null)
  const [outlookHome, setOutlookHome] = useState<HTMLElement | null>(null)
  const hourly = hours && hours.length > 1 && hours[1] - hours[0] <= 1
  const pinChart = pins.length > 0 && hours && (
    <div className="space-y-2">
      <PinList pins={pins} onRemove={remove} />
      <div className="text-sm font-medium in-data-[land-panel]:text-xs">
        {title}
        {unit.name ? ` (${unit.name})` : ""},{" "}
        {hourly ? "hourly" : "every 4 hours"}
        {loaded < hours.length && " · loading…"}
      </div>
      <TimeSeriesChart
        times={chartTimes}
        series={chartSeries}
        unit={unit}
        selectedIndex={Math.round(
          bracket(hours, shownHour).step + bracket(hours, shownHour).blend
        )}
        onSelectIndex={(i) => {
          setPlaying(false)
          setHourClamped(hours[i])
        }}
        formatValue={(x) => x.toFixed(unit.digits(variable.digits))}
        formatTime={(t) => dayHourFormat.format(t)}
        height={200}
        label={`${variable.label} over the three days of the forecast`}
        csvName={`forecast-${manifest?.date}-${regionId}-${variable.id}-${level}`}
      />
      <p className="mt-1 text-xs text-[#666666] in-data-[land-panel]:hidden dark:text-[#9c9c9c]">
        Dashed: the {areaLabel} average. Pin values are the model cell under the
        pin.
      </p>
    </div>
  )

  const camera = useStartCamera(
    urlRead,
    url.camera,
    settings.camera ?? NARROW_CAMERA,
    () => settings.camera ?? fillingCamera(),
    regionId
  )
  const [mapZoom, setMapZoom] = useState<number | null>(null)

  // ---------------------------------------------------------------- legend
  // Changes only when the rounded number does, not at every step of a zoom
  const exaggeration = Number(
    exaggerationAt(
      // deck.gl's zoom is one less than the site's
      (mapZoom ?? camera?.initial[2] ?? 8) - 1
    ).toPrecision(1)
  )
  const legend = (
    <MapLegend title={title}>
      {variable.raised ? (
        <p className="text-xs">
          The water stands as high as the tide, drawn about{" "}
          <strong>{exaggeration.toLocaleString("en-US")} times</strong> taller
          than life.
        </p>
      ) : (
        <ColorLegend
          scale={scale}
          unit={unit}
          format={(
            v,
            digits = range[1] - range[0] < 2
              ? 2
              : range[1] - range[0] < 10
                ? 1
                : 0
          ) => v.toFixed(digits)}
          marker={hoverKnown ? hoverValue : null}
          marks={variable.threshold ? [variable.threshold.value] : undefined}
        />
      )}
      {hasSection ? (
        <p className="mt-0.5 text-[11px] opacity-75 max-md:hidden">
          LiveOcean&rsquo;s values at {section.section?.levels.length ?? 12}{" "}
          depths, joined up. Every 4 hours. The map draws depths larger than
          life; the numbers on it are the true ones.
        </p>
      ) : (
        <p className="mt-0.5 text-[11px] opacity-75">
          {
            // The hints are for the surface: say which depth this is instead
            level === "surface"
              ? variable.hint
              : variable.hint.replace(
                  "at the surface",
                  level === "bottom"
                    ? "at the bottom"
                    : `at ${levelLabel(level, system)}`
                )
          }
          {variable.threshold &&
            ` · notch: ${variable.threshold.label.toLowerCase()}`}
        </p>
      )}
      {/* four to a row, or three on a narrow card */}
      <div className="@container mt-1.5">
        <ToggleGroup
          className="grid w-full min-w-0 grid-flow-row grid-cols-3 @[15rem]:grid-cols-4"
          aria-label="Variable"
          value={variable.id}
          onValueChange={(v) => v && set({ variable: v })}
        >
          {variables.map((v) => (
            <ToggleGroupItem
              key={v.id}
              value={v.id}
              title={v.label}
              className="px-1"
            >
              {v.short}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      {levels.length > 1 && !hasSection && (
        // One row when the card is wide enough, and when it is drawn narrow,
        // three to a row: never wider than the card
        <div className="@container mt-1">
          <ToggleGroup
            className="flex w-full min-w-0 flex-wrap"
            aria-label="Depth"
            value={level}
            onValueChange={(l) =>
              l && set({ level: FORECAST_URL_STATE.level.parse(l) })
            }
          >
            {levels.map((l) => (
              <ToggleGroupItem
                key={l}
                value={l}
                className="flex-auto basis-[30%] px-1 @[15rem]:basis-auto"
              >
                {levelLabel(l, system)}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </div>
      )}
      {!hasSection && !isDrawing && (
        <ToggleGroup
          className="mt-1 flex w-full min-w-0 flex-wrap"
          aria-label="Model"
          value={regionId}
          onValueChange={changeRegion}
        >
          {Object.keys(manifest?.regions ?? REGION_SETTINGS).map((id) => (
            <ToggleGroupItem
              key={id}
              value={id}
              className="flex-auto px-1"
              title={manifest?.regions[id]?.label}
            >
              {REGION_SETTINGS[id]?.short ?? id}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      )}
    </MapLegend>
  )

  const status = manifestError
    ? "No forecast to show"
    : hasSection
      ? section.failed && !slice
        ? "Couldn't load this hour"
        : waiting || isLoading
          ? "Loading…"
          : `${dockDate.format(shownTime)} · ${relative(shownTime, now).toLowerCase()}`
      : failed && !current
        ? "Couldn't load this hour"
        : waiting || isLoading
          ? "Loading…"
          : manifest
            ? `${dockDate.format(shownTime)} · ${relative(shownTime, now).toLowerCase()}`
            : "Loading…"

  const nowOnStrip = nowHour >= 0 && nowHour <= lastHour ? nowHour : null
  const controls = hasSection ? (
    <SectionDock
      label={manifest ? dockTime.format(shownTime) : "Forecast"}
      status={status}
      playing={playing}
      onTogglePlay={() => setPlaying((p) => !p)}
      onStep={step}
      hour={shownHour}
      lastHour={lastHour}
      nowHour={nowOnStrip}
      onHour={(h) => {
        setPlaying(false)
        setHourClamped(h)
      }}
      hourText={longFormat.format(shownTime)}
      section={hold(section.section)}
      slice={slice}
      failed={section.failed}
      isDry={section.isDry}
      scale={scale}
      variable={variable}
      hover={sectionHover}
      onHover={setSectionHover}
      onNew={startSection}
      onClose={endSection}
    />
  ) : (
    <TimeDock
      label={manifest ? dockTime.format(shownTime) : "Forecast"}
      status={status}
      playing={playing}
      onTogglePlay={() => setPlaying((p) => !p)}
      onStep={(d) => step(d)}
      unit="hour"
      extra={
        <PanelButton
          onClick={isDrawing ? endSection : startSection}
          aria-pressed={isDrawing}
          title="Cut through the water along a line you draw"
          data-testid="section-button"
        >
          {isDrawing ? "Cancel" : "Cross-section"}
        </PanelButton>
      }
    >
      {isDrawing ? (
        <SectionPrompt hasFirst={!!firstEnd} />
      ) : (
        <>
          {mooring && (
            <TideLine mooring={mooring} hour={tideHour} withWind={showWind} />
          )}
          <HoverStrip
            range={[0, times.length - 1]}
            describe={(i) => {
              const z = mooring?.zeta[i]
              const w = mooring && showWind ? windAt(mooring.wind, i) : null
              return (
                <>
                  <strong className="block">
                    {longFormat.format(times[i])}
                  </strong>
                  {z !== undefined && z === z && (
                    <span className="block">
                      Sea level {signedLevel(z, system)}
                    </span>
                  )}
                  {w && <span className="block">Wind {windText(w)}</span>}
                </>
              )
            }}
          >
            <TimelineStrip
              times={times.length > 1 ? times : [0, 1]}
              values={mooring?.zeta}
              selectedIndex={Math.round(shownHour)}
              onSelectIndex={(i) => {
                setPlaying(false)
                setHourClamped(i)
              }}
              marker={
                nowHour >= 0 && nowHour <= lastHour
                  ? { time: now, label: "Now" }
                  : undefined
              }
              bands={nightBands}
              ticks={ticks}
              label="Hour of the forecast"
              formatValue={(v) => `sea level ${signedLevel(v, system)}`}
              formatTime={(t) => longFormat.format(t)}
            />
          </HoverStrip>
        </>
      )}
    </TimeDock>
  )

  const outlook = outlookState.data
  const focusDay = outlook
    ? Math.min(
        outlook.dayStarts.length - 1,
        Math.max(0, Math.floor(nowHour / 24))
      )
    : 0
  const where = targetPin ? `Pin ${targetPin.slot + 1}` : "the water on screen"
  const blurbContext = outlook && {
    where,
    dayName: (d: number) =>
      dayNameFormat.format(outlook.dayStarts[d] + 12 * HOUR_MS),
    focus: focusDay,
    system,
    season: seasonOf(outlook.dayStarts[focusDay] + 12 * HOUR_MS),
  }
  const blurbs =
    outlook && blurbContext
      ? blurbsFor(outlook, blurbContext)
      : outlookState.data === null
        ? []
        : null
  const summary =
    blurbs?.length && blurbContext ? summaryOf(blurbs, blurbContext) : null
  // A blurb's id is its variable, or its variable and level for those
  // judged by a threshold: the row of what is on the map is the one explained
  const selectedBlurb =
    blurbs?.find((b) => b.id === `${variable.id}-${level}`) ??
    blurbs?.find((b) => b.id === variable.id) ??
    blurbs?.find((b) => b.id.startsWith(`${variable.id}-`))
  const selectBlurb = (id: string) => {
    const [v, l = "surface"] = id.split("-")
    if (!variables.some((x) => x.id === v)) return null
    return () => {
      set({ variable: v, level: FORECAST_URL_STATE.level.parse(l) })
    }
  }
  // --------------------------------------------------------------- briefing
  // The days to come in words, from now or the start of an old forecast
  const measured = useModelCheck(true)
  const from = nowHour >= 0 && nowHour <= lastHour ? now : start
  const seasonMonth = new Date(from).getUTCMonth() + 1
  const trust =
    measured && viewBox
      ? (["temp", "salt", "oxygen", "NO3"] as const).map(
          (field): [typeof field, CheckResult | null] => [
            field,
            checkCells(measured, cellsIn(measured, viewBox), {
              field,
              band: "surface",
              month: seasonMonth,
            }),
          ]
        )
      : []
  const briefing = [
    mooring?.wind &&
      tideAndWind &&
      windSentence(
        mooring.label,
        { start: tideAndWind.start, u: mooring.wind.u, v: mooring.wind.v },
        from
      ),
    mooring &&
      tideAndWind &&
      tideSentence(mooring.zeta, tideAndWind.start, from, system),
    summary,
    outlook &&
      blurbContext &&
      changeOfNote(outlook, focusDay, blurbContext.dayName, system),
    trustSentence(trust, system),
  ].filter((s): s is string => !!s)
  const outlookPanel = manifest?.daily && (
    <OutlookPanel
      briefing={briefing}
      summary={summary}
      blurbs={blurbs}
      selected={selectedBlurb?.id ?? null}
      onSelect={selectBlurb}
      loading={outlookState.isValidating}
      failed={!!outlookState.error && !outlook}
      targets={[
        { value: "view", label: "On screen" },
        ...pins.map((p) => ({
          value: `pin-${p.id}`,
          label: `Pin ${p.slot + 1}`,
        })),
      ]}
      target={targetPin ? chosenTarget : "view"}
      onTarget={setChosenTarget}
      footnote={
        outlook
          ? `Each day's forecast mean over ${targetPin ? "the pin's block of 8 × 8 model cells" : "the water on screen"}, ranked among the same water's daily means on every day within ${outlook.baseline.window} days of the date in ${outlook.baseline.from}–${outlook.baseline.to} (LiveOcean's ${outlook.baseline.model} hindcast). Bars: the usual range (10th–90th percentile), its middle half darker, the median, and a dot per forecast day.`
          : ""
      }
    />
  )

  const panel = (
    <section className="not-prose space-y-3" aria-label="Investigate">
      <div ref={setOutlookHome} />
      <h3 className="text-lg font-semibold">Compare places</h3>
      {pins.length === 0 && <PinList pins={[]} onRemove={remove} />}
      <div ref={setChartHome} />
      {manifest && (
        <p className="text-xs text-[#666666] dark:text-[#9c9c9c]">
          Forecast of {manifest.date}, starting {longFormat.format(start)}.
        </p>
      )}
    </section>
  )

  const regionValue = (id: string) => {
    const values = series?.regions[id]
    if (!values || !hours) return null
    const v = interpolateAt(hours, values, shownHour)
    return v === v
      ? {
          value: unit.text(v, variable.digits),
        }
      : null
  }

  // A cross-section needs the map to itself
  const landPanels: LandPanel[] = hasSection
    ? []
    : [
        ...(pinChart
          ? [
              {
                id: "pinChart",
                title: "Pins",
                priority: 2,
                content: pinChart,
                home: chartHome,
                size: { width: 300, height: 340 },
                narrow: 246,
              },
            ]
          : []),
        ...(outlookPanel
          ? [
              {
                id: "outlook",
                title: "Forecast in words",
                // what the page is for: on the map, like the legend
                priority: 1,
                content: outlookPanel,
                home: outlookHome,
                // wide enough for a row's name, bar and longest badge
                size: { width: 340, height: 330 },
                narrow: 300,
              },
            ]
          : []),
      ]

  return (
    <ExplorerLayout
      about={about}
      className={PIN_COLOR_VARS}
      panel={panel}
      map={
        <>
          {manifestError && (
            <DataNotice>
              The forecast could not be loaded. It is published once a day; try
              again later.
            </DataNotice>
          )}
          {camera ? (
            <ClientFieldMap
              // A region is its own map, opening where that region is
              key={regionId}
              initialLat={camera.initial[0]}
              initialLong={camera.initial[1]}
              zoom={camera.initial[2]}
              heightClassName={
                hasSection && !isWide
                  ? NARROW_SECTION_HEIGHT
                  : EXPLORER_MAP_HEIGHT
              }
              grid={grid}
              values={hold(shown?.values)}
              valuesNext={hold(shown?.valuesNext)}
              blend={blend}
              scale={scale}
              pins={hasSection ? [] : toMapPins(pins, mapIsDark)}
              onMovePin={move}
              regionBox={null}
              onHover={onHover}
              onClick={(at) => {
                if (hasSection) return
                if (isDrawing) placeEnd(at)
                else pinAt(at)
              }}
              section={
                hasSection || isDrawing
                  ? {
                      points: hasSection
                        ? linePoints
                        : firstEnd
                          ? [firstEnd]
                          : [],
                      onPoints: (points) =>
                        hasSection
                          ? set({ section: points })
                          : setFirstEnd(points[0]),
                      drawn: hold(section.section),
                      values: hold(slice?.values),
                      valuesNext: hold(slice?.valuesNext),
                      blend: slice?.blend ?? 0,
                      hover: sectionHover,
                      onHover: setSectionHover,
                      focus: facing,
                    }
                  : null
              }
              onViewChange={(view) => {
                followView(view)
              }}
              onCameraChange={(at) => {
                record({ camera: camera.toLink(at) })
                setMapZoom(Math.round(at.zoom * 10) / 10)
              }}
              wind={hasSection ? null : mapWind}
              regions={
                hasSection
                  ? undefined
                  : placeRegions(grid?.regions, regionValue)
              }
              legend={legend}
              check={
                hasSection
                  ? undefined
                  : checkSpec({
                      variable: variable.id,
                      level,
                      month: new Date(shownTime).getUTCMonth() + 1,
                      isForecast: true,
                    })
              }
              landPanels={landPanels}
              readout={
                hover && hoverKnown && !hasSection && !isDrawing
                  ? {
                      lat: hover.lat,
                      lng: hover.lng,
                      content: (
                        <>
                          <strong>
                            {formatValue(variable, hoverValue, system)}
                          </strong>
                          <br />
                          {dayHourFormat.format(shownTime)}
                          <br />
                          <span className="opacity-75">
                            {formatLatLng(hover.lat, hover.lng)}
                          </span>
                        </>
                      ),
                    }
                  : null
              }
              controls={controls}
              // The bottom is drawn on the sea floor's relief, a depth as a
              // level sheet above it
              surface={level === "surface" ? "sea-level" : "sea-floor"}
              depth={Number(level) || undefined}
              heights={
                variable.raised && !hasSection
                  ? { base: range[0] * LOWEST_WATER, color: variable.raised }
                  : null
              }
            />
          ) : (
            <ClientMapViewLoadingSkeleton />
          )}
        </>
      }
    >
      {children}
    </ExplorerLayout>
  )
}
