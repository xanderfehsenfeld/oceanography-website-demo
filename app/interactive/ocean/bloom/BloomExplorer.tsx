"use client"

import {
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { SegmentedControl, Select, Skeleton } from "@radix-ui/themes"
import { useTheme } from "next-themes"
import { FaChevronLeft, FaChevronRight, FaPause, FaPlay } from "react-icons/fa"

import {
  blockIndex,
  describeDefinition,
  describeTrend,
  differenceField,
  formatDayOfYear,
  startDay,
  startField,
} from "@/lib/ocean/bloom"
import {
  dateRamp,
  divergingEarlyLate,
  makeColorScale,
} from "@/lib/ocean/colormap"
import { NO_DATA } from "@/lib/ocean/encoding"
import { fetchBloomYear } from "@/lib/ocean/fetchers"
import { LAND_FILL_CELLS } from "@/lib/ocean/field-texture"
import {
  cellIndex,
  formatLatLng,
  nearestDataCell,
  type Cell,
  type OceanGrid,
} from "@/lib/ocean/grid"
import type {
  BloomManifest,
  BloomStats,
  SurfaceManifest,
} from "@/lib/ocean/types"
import { mapCamera, numberLists, oneOf, text, useUrlState } from "@/lib/url-state"
import ColorLegend from "@/components/charts/color-legend"
import TimelineStrip from "@/components/charts/timeline-strip"
import ClientFieldMap from "@/components/map/client-field-map"
import { ClientMapViewLoadingSkeleton } from "@/components/map/client-map-view"
import { NO_VALUE } from "@/components/map/deck/field-layer"

import MapLegend from "../_shared/MapLegend"
import PanelButton from "../_shared/PanelButton"
import PinList from "../_shared/PinList"
import { PIN_COLOR_VARS, PIN_COLORS, usePins } from "../_shared/pins"
import { useMonthClock } from "../_shared/useMonthClock"
import { useOcean } from "../_shared/useOcean"
import { useYearFiles } from "../_shared/useYearFiles"
import DateLegend from "./DateLegend"
import ModelNote from "./ModelNote"
import PinSeries from "./PinSeries"
import TrendChart from "./TrendChart"

const VIEWS = ["date", "diff"] as const
type View = (typeof VIEWS)[number]

const URL_STATE = {
  year: text("y", /^\d{4}$/),
  view: oneOf("v", VIEWS, "date"),
  region: text("region", /^[a-z]+$/, "pugetsound"),
  /** lat, lng, zoom */
  camera: mapCamera("c"),
  /** lat, lng of each pin */
  pins: numberLists("p", 2),
}

// 2019: an early year inside the Salish Sea and a late one on the inner
// shelf, so the first map shows that the dates differ from place to place
const DEFAULT_YEAR = 2019
// The Salish Sea and the shelf together, in the narrow map column
const DEFAULT_CAMERA = [47.7, -124.1, 7]
/** 1 February to 1 June; earlier and later starts take the end colours */
const DATE_RANGE: [number, number] = [32, 152]
/** days earlier (-) or later (+) than the cell's usual start */
const DIFF_RANGE: [number, number] = [-30, 30]
/** Playback: how long each year takes. Frames in between are blends. */
const YEAR_MS = 1400
/** Mid grey: in neither colour scale, and hatched by the field layer */
const NO_START = { color: [128, 128, 128] as [number, number, number] }
const NO_START_CSS = "rgb(128,128,128)"

/** The model's unit string, typeset; anything unexpected is shown as it is. */
const prettyUnits = (units: string) =>
  units === "millimole_nitrogen meter-3" ? "mmol N m⁻³" : units

/** "in Puget Sound", "on the ... shelf": a region as it reads in a sentence. */
const placePhrase = (region: { id: string; label: string }) =>
  region.id === "all"
    ? "across the whole map"
    : region.id === "shelf"
      ? `on the ${region.label}`
      : region.id === "georgia" || region.id === "juandefuca"
        ? `in the ${region.label}`
        : `in ${region.label}`

const daysWord = (n: number) => `${n} day${n === 1 ? "" : "s"}`

export default function BloomExplorer({ children }: { children: ReactNode }) {
  const { resolvedTheme } = useTheme()
  const isDark = resolvedTheme === "dark"

  const { values: url, set, record, ready } = useUrlState(URL_STATE)

  const { data: grid, error: gridError } = useOcean<OceanGrid>([
    "ocean",
    "grid",
  ])
  const { data: manifest, error: manifestError } = useOcean<BloomManifest>([
    "ocean",
    "bloom-manifest",
  ])
  const { data: stats, error: statsError } = useOcean<BloomStats>([
    "ocean",
    "bloom-stats",
  ])
  const { data: median, error: medianError } = useOcean<Uint8Array>([
    "ocean",
    "bloom-median",
  ])
  // One small map per year, all requested as soon as the manifest is in:
  // after that, changing year never waits on the network.
  const { years: files, failed } = useYearFiles(
    manifest?.start.files.length ?? 0,
    fetchBloomYear
  )

  const years = useMemo(() => manifest?.years ?? [DEFAULT_YEAR], [manifest])
  const noBloom = manifest?.noBloom ?? 254
  const view: View = url.view

  const indexOfYear = (y: number) => {
    const i = years.indexOf(y)
    return i < 0 ? null : i
  }
  const yearIndex =
    indexOfYear(Number(url.year)) ??
    indexOfYear(DEFAULT_YEAR) ??
    years.length - 1

  const onYear = useCallback(
    (i: number) => set({ year: String(years[i]) }),
    [set, years]
  )
  // The page's one clock, counted in years. (useMonthClock only counts
  // steps; here a step is a year.)
  const clock = useMonthClock({
    month: yearIndex,
    monthCount: years.length,
    monthMs: YEAR_MS,
    onChange: onYear,
  })
  const { playing, goTo } = clock
  const shownIndex = clock.shownMonth
  const shownYear = years[shownIndex]

  // ------------------------------------------------------------- fields

  // Built once per view when the files arrive (a few milliseconds each),
  // so the same array is handed to the map every time a year is shown: the
  // field layer then knows it is already on the GPU.
  const fields = useMemo(
    () =>
      files.map((bytes) =>
        !bytes || (view === "diff" && !median)
          ? null
          : view === "diff"
            ? differenceField(bytes, median!, noBloom, NO_VALUE)
            : startField(bytes, noBloom, NO_VALUE)
      ),
    [files, median, noBloom, view]
  )

  const baseIndex = clock.baseMonth
  const field = fields[baseIndex] ?? null
  const nextField =
    playing && baseIndex + 1 < years.length
      ? (fields[baseIndex + 1] ?? null)
      : null

  const scale = useMemo(
    () =>
      view === "diff"
        ? makeColorScale(divergingEarlyLate(), DIFF_RANGE)
        : makeColorScale(dateRamp(), DATE_RANGE),
    [view]
  )

  // ------------------------------------------------------- hover and pins

  const hasData = useCallback(
    (cell: Cell) =>
      !!grid && !!median && median[cellIndex(grid, cell)] !== NO_DATA,
    [grid, median]
  )
  const { pins, add, move, remove } = usePins(grid, hasData)
  const [hover, setHover] = useState<{
    lat: number
    lng: number
    cell: Cell | null
  } | null>(null)
  const cellAt = (at: { lat: number; lng: number }) =>
    grid
      ? nearestDataCell(grid, at.lat, at.lng, hasData, LAND_FILL_CELLS)
      : null

  // Pins in the link are placed once the grid can snap them to water; from
  // then on the link follows the pins.
  const pinsRestored = useRef(false)
  useEffect(() => {
    if (pinsRestored.current || !ready || !grid || !median) return
    pinsRestored.current = true
    for (const [lat, lng] of url.pins) add(lat, lng)
  }, [ready, grid, median, url.pins, add])
  useEffect(() => {
    if (pinsRestored.current) record({ pins: pins.map((p) => [p.lat, p.lng]) })
  }, [pins, record])

  const shownBytes = files[shownIndex]
  const hoverIndex = hover?.cell && grid ? cellIndex(grid, hover.cell) : null
  const hoverStart =
    hoverIndex !== null ? startDay(shownBytes?.[hoverIndex], noBloom) : null
  const hoverUsual =
    hoverIndex !== null ? startDay(median?.[hoverIndex], noBloom) : null
  const hoverDiff =
    hoverStart !== null && hoverUsual !== null ? hoverStart - hoverUsual : null

  // The daily series behind the pins: the surface explorer's block
  // averages, and the detection the pipeline ran on those same blocks.
  const hasPins = pins.length > 0
  const { data: surface, error: surfaceError } = useOcean<SurfaceManifest>(
    hasPins ? ["ocean", "surface-manifest"] : null
  )
  const { data: blocks, error: blocksError } = useOcean<{
    start: Uint8Array
    threshold: Float32Array
  }>(hasPins ? ["ocean", "bloom-blocks"] : null)
  const cellsKey = pins.map((p) => `${p.row},${p.col}`).join(";")
  const {
    data: pinValues,
    error: pinError,
    isLoading: pinsLoading,
  } = useOcean<Float32Array[]>(
    hasPins && manifest
      ? ["ocean", "point-series-many", manifest.variable, cellsKey]
      : null
  )

  // ------------------------------------------------------------- series

  const regions = manifest?.regions
  const region = regions?.find((r) => r.id === url.region) ?? regions?.[0]
  const regionStats = region && stats?.regions[region.id]

  const times = useMemo(() => years.map((y) => Date.UTC(y, 0, 1)), [years])
  const stripValues = useMemo(
    () => regionStats && regionStats.median.map((v) => v ?? NaN),
    [regionStats]
  )

  const loadedYears = files.filter(Boolean).length
  const allLoaded = files.length > 0 && loadedYears === files.length
  const missing = manifestError || statsError || gridError || medianError
  const isLoading = !grid || !field
  const units = manifest ? prettyUnits(manifest.sourceUnits) : ""

  // The panels below are built with useMemo so that playback, which
  // re-renders this component on every frame to move the blend, doesn't
  // re-render them until the year (or something they show) changes.

  const legend = useMemo(
    () => (
      <MapLegend
        title={
          view === "diff"
            ? `Bloom start in ${shownYear}, compared with usual`
            : `Day the spring bloom starts, ${shownYear}`
        }
      >
        {view === "diff" ? (
          <ColorLegend
            scale={scale}
            units=""
            format={(v) =>
              v === 0
                ? "as usual"
                : `${Math.abs(v)} d ${v < 0 ? "earlier" : "later"}`
            }
            marker={hoverDiff}
          />
        ) : (
          <DateLegend scale={scale} marker={hoverStart} />
        )}
        <div
          className="mt-1.5 flex items-center gap-1.5 text-[11px]"
          data-testid="no-start-key"
        >
          <span
            aria-hidden
            className="inline-block h-3 w-5 rounded-[2px]"
            style={{
              background: `repeating-linear-gradient(45deg, ${NO_START_CSS} 0 3px, #cfcfcf 3px 4px)`,
            }}
          />
          {view === "diff"
            ? "No start, or too few years to say what is usual"
            : "No bloom start found"}
        </div>
        <ModelNote short />
      </MapLegend>
    ),
    [view, shownYear, scale, hoverDiff, hoverStart]
  )

  const controls = useMemo(
    () => (
      <div className={isDark ? "" : "dark"}>
        <div
          className="flex flex-col gap-2 border bg-background p-3 text-foreground"
          onPointerMove={(e) => e.stopPropagation()}
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs" id="view-label">
              Show
            </span>
            <SegmentedControl.Root
              size="1"
              value={view}
              aria-labelledby="view-label"
              onValueChange={(v) => set({ view: v as View })}
            >
              <SegmentedControl.Item value="date">
                Start date
              </SegmentedControl.Item>
              <SegmentedControl.Item value="diff">
                Versus usual
              </SegmentedControl.Item>
            </SegmentedControl.Root>
            <div className="ml-auto flex items-center gap-1">
              <PanelButton
                aria-label="Previous year"
                onClick={() => goTo(shownIndex - 1)}
              >
                <FaChevronLeft />
              </PanelButton>
              <PanelButton
                aria-label={playing ? "Pause" : "Play through the years"}
                onClick={clock.toggle}
              >
                {playing ? <FaPause /> : <FaPlay />}
              </PanelButton>
              <PanelButton
                aria-label="Next year"
                onClick={() => goTo(shownIndex + 1)}
              >
                <FaChevronRight />
              </PanelButton>
            </div>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <Skeleton loading={isLoading && !missing}>
              <strong className="text-sm" data-testid="year-label">
                {shownYear}
              </strong>
            </Skeleton>
            <span className="text-xs opacity-80">
              {allLoaded || missing
                ? view === "diff"
                  ? "Days from each place’s median start over all the years"
                  : "First day of the spring rise in surface phytoplankton"
                : `Loading years… ${loadedYears} of ${files.length || "?"}`}
            </span>
          </div>
          <TimelineStrip
            times={times}
            values={stripValues}
            selectedIndex={shownIndex}
            onSelectIndex={goTo}
            label={`Year, with the median bloom start in ${region?.label ?? "the region"}`}
            formatValue={(v) => formatDayOfYear(v)}
            formatTime={(t) => String(new Date(t).getUTCFullYear())}
          />
          <p className="text-xs opacity-80">
            Line: median start in {region?.label ?? "the region"}
            {regionStats && regionStats.median[shownIndex] !== null && (
              <>
                ,{" "}
                <strong>
                  {formatDayOfYear(regionStats.median[shownIndex]!, shownYear)}
                </strong>{" "}
                in {shownYear} (higher is later)
              </>
            )}
          </p>
          <p
            className="min-h-[2.5em] text-xs tabular-nums"
            data-testid="readout"
          >
            {hover && hover.cell && shownBytes ? (
              <>
                {formatLatLng(hover.lat, hover.lng)}:{" "}
                {hoverStart !== null ? (
                  <>
                    bloom starts{" "}
                    <strong>{formatDayOfYear(hoverStart, shownYear)}</strong>{" "}
                    {shownYear}
                    {hoverDiff !== null && hoverUsual !== null ? (
                      <>
                        ,{" "}
                        {hoverDiff === 0
                          ? "the usual day here"
                          : `${daysWord(Math.abs(hoverDiff))} ${hoverDiff < 0 ? "earlier" : "later"} than usual here (${formatDayOfYear(hoverUsual, shownYear, true)})`}
                      </>
                    ) : (
                      <>; too few years with a start to say what is usual</>
                    )}
                  </>
                ) : (
                  <strong>no bloom start found in {shownYear}</strong>
                )}
              </>
            ) : hover ? (
              <>{formatLatLng(hover.lat, hover.lng)}: no ocean data here</>
            ) : (
              <>Hover over the water to read dates. Click to pin a point.</>
            )}
          </p>
        </div>
      </div>
    ),
    [
      isDark,
      view,
      shownIndex,
      shownYear,
      playing,
      clock.toggle,
      isLoading,
      missing,
      allLoaded,
      loadedYears,
      files.length,
      times,
      stripValues,
      region,
      regionStats,
      hover,
      hoverStart,
      hoverDiff,
      hoverUsual,
      shownBytes,
      goTo,
      set,
    ]
  )

  const panel = useMemo(() => {
    const now = regionStats?.median[shownIndex]
    const withoutStart = regionStats
      ? 1 - regionStats.found[shownIndex] / regionStats.cells
      : 0
    const place = region ? placePhrase(region) : ""
    const seriesStart = surface ? Date.parse(`${surface.start}T00:00:00Z`) : 0

    return (
      <section className="not-prose mb-6 space-y-3" aria-label="Investigate">
        <h3 className="text-lg font-semibold">When the bloom starts</h3>

        <label className="flex flex-wrap items-center gap-2 text-sm">
          Region:
          <Select.Root
            value={region?.id ?? ""}
            onValueChange={(id) => set({ region: id })}
            size="1"
          >
            <Select.Trigger aria-label="Region" />
            <Select.Content>
              {regions?.map((r) => (
                <Select.Item key={r.id} value={r.id}>
                  {r.label}
                </Select.Item>
              ))}
            </Select.Content>
          </Select.Root>
        </label>

        <p className="text-sm" data-testid="region-summary">
          {regionStats && region ? (
            now !== null && now !== undefined ? (
              <>
                In <strong>{shownYear}</strong>, the bloom {place} started
                around <strong>{formatDayOfYear(now, shownYear)}</strong> in the
                model: that is the median of its{" "}
                {regionStats.cells.toLocaleString("en-US")} grid cells, and the
                middle half of them started between{" "}
                {formatDayOfYear(regionStats.q25[shownIndex]!, shownYear)} and{" "}
                {formatDayOfYear(regionStats.q75[shownIndex]!, shownYear)}.
                {withoutStart >= 0.005 && (
                  <>
                    {" "}
                    No start was found in {(100 * withoutStart).toFixed(1)}% of
                    the cells.
                  </>
                )}
              </>
            ) : (
              <>
                No bloom start was found {place} in {shownYear}.
              </>
            )
          ) : missing ? (
            <>No regional data.</>
          ) : (
            <>Loading regional dates…</>
          )}
        </p>

        {regionStats && (
          <div>
            <p className="mb-1 text-sm font-medium">
              Bloom start by year, {region?.label}
            </p>
            <TrendChart
              years={years}
              median={regionStats.median}
              q25={regionStats.q25}
              q75={regionStats.q75}
              trend={regionStats.trend}
              selectedIndex={shownIndex}
              onSelectIndex={goTo}
              label={`Bloom start date by year in ${region?.label}: median and middle half of the grid cells, with a trend line; ${shownYear} selected`}
            />
            <p className="mt-1 text-sm" data-testid="trend-summary">
              <strong>Is it getting earlier?</strong>{" "}
              {describeTrend(regionStats.trend)}
            </p>
            <p className="mt-1 text-xs text-[#666666] dark:text-[#9c9c9c]">
              Click the chart to choose a year. The trend is an ordinary
              least-squares line through the {regionStats.trend.n} yearly
              medians; its uncertainty comes from how far the years scatter
              about the line. {regionStats.trend.n} points are few, and the
              dates themselves depend on the definition below.
            </p>
          </div>
        )}

        {manifest && (
          <p className="text-sm" data-testid="definition">
            <strong>What &ldquo;starts&rdquo; means here:</strong>{" "}
            {describeDefinition(manifest.definition)}. The map, the chart and
            the pinned series all use this one rule.
          </p>
        )}

        <ModelNote />

        <PinList pins={pins} onRemove={remove} />
        {hasPins && manifest && (
          <div className="space-y-3">
            <p className="text-sm font-medium">
              Daily surface phytoplankton at the pins in {shownYear}, {units}
              {pinsLoading && " (loading…)"}
            </p>
            {pinError || blocksError || surfaceError ? (
              <p className="text-sm" role="alert" data-testid="pin-missing">
                The daily series for pinned points could not be loaded (the
                surface explorer&rsquo;s series files or this page&rsquo;s block
                files are missing). The map and the regional chart still work.
              </p>
            ) : (
              <>
                {pins.map((p, k) => {
                  const b = blocks
                    ? blockIndex(p.row, p.col, shownIndex, manifest.blocks)
                    : -1
                  return (
                    <PinSeries
                      key={p.id}
                      pin={p}
                      year={shownYear}
                      values={surface ? pinValues?.[k] : undefined}
                      seriesStart={seriesStart}
                      definition={manifest.definition}
                      threshold={blocks ? blocks.threshold[b] : NaN}
                      blockStart={
                        blocks ? startDay(blocks.start[b], noBloom) : null
                      }
                      cellStart={
                        grid
                          ? startDay(shownBytes?.[cellIndex(grid, p)], noBloom)
                          : null
                      }
                      blockCells={manifest.blocks.blockSize}
                      units={units}
                    />
                  )
                })}
                <p className="text-xs text-[#666666] dark:text-[#9c9c9c]">
                  Each curve is the average over a block of{" "}
                  {manifest.blocks.blockSize} × {manifest.blocks.blockSize}{" "}
                  model cells around the pin (about 4 km across in Puget Sound,
                  wider offshore), stored in steps of 1 to 2%: the finest daily
                  series this site keeps. The start and threshold marked on it
                  were found on that same block average, by the same rule as the
                  map. The map dates every cell separately, so the pinned
                  cell&rsquo;s own date can differ; it is drawn as a dashed line
                  when it does.
                </p>
              </>
            )}
          </div>
        )}
      </section>
    )
  }, [
    regionStats,
    shownIndex,
    shownYear,
    region,
    regions,
    years,
    missing,
    manifest,
    pins,
    hasPins,
    pinValues,
    pinsLoading,
    pinError,
    blocksError,
    surfaceError,
    blocks,
    surface,
    grid,
    shownBytes,
    noBloom,
    units,
    remove,
    goTo,
    set,
  ])

  const mapPins = useMemo(
    () =>
      pins.map((p) => ({
        id: p.id,
        lat: p.lat,
        lng: p.lng,
        label: String(p.slot + 1),
        color: PIN_COLORS[isDark ? "dark" : "light"][p.slot],
      })),
    [pins, isDark]
  )

  const camera = url.camera ?? DEFAULT_CAMERA

  return (
    <>
      {(missing || failed > 0) && (
        <p
          role="alert"
          data-testid="data-missing"
          className="not-prose mb-2 rounded border border-amber-600/50 bg-amber-50 px-3 py-2 text-sm text-[#4a3b12] dark:border-amber-400/40 dark:bg-amber-950/40 dark:text-amber-100"
        >
          {missing ? (
            <>
              <strong>The bloom-timing data isn&rsquo;t available.</strong>{" "}
              {gridError && !manifestError
                ? "The model grid (grid.json) could not be loaded."
                : "The files for this page (bloom/manifest.json, bloom/regions.json and the yearly maps) could not be loaded; they may not have been published yet."}{" "}
              The map and the explanation below still work.
            </>
          ) : (
            <>
              {failed} of {files.length} yearly maps could not be loaded; those
              years show no dates on the map.
            </>
          )}
        </p>
      )}
      <div className={`gap-4 lg:flex ${PIN_COLOR_VARS}`}>
        {/* The camera in the link is only read when the map is created */}
        {ready ? (
          <ClientFieldMap
            initialLat={camera[0]}
            initialLong={camera[1]}
            zoom={camera[2]}
            grid={grid}
            values={field}
            valuesNext={nextField}
            blend={clock.blend}
            noValue={NO_START}
            scale={scale}
            pins={mapPins}
            onMovePin={move}
            regionBox={region?.box ?? null}
            regionOutline={region?.polygon ?? null}
            onHover={(at) =>
              setHover(at && grid ? { ...at, cell: cellAt(at) } : null)
            }
            onClick={(at) => {
              add(at.lat, at.lng)
              if (grid) setHover({ ...at, cell: cellAt(at) })
            }}
            onCameraChange={({ lat, lng, zoom }) => {
              const moved = [lat, lng, zoom].some(
                (v, i) => Math.abs(v - DEFAULT_CAMERA[i]) > 1e-3
              )
              record({ camera: moved ? [lat, lng, zoom] : null })
            }}
            legend={legend}
            controls={controls}
          />
        ) : (
          <ClientMapViewLoadingSkeleton />
        )}

        <div className="flex-1 gap-2">
          {panel}
          {children}
        </div>
      </div>
    </>
  )
}
