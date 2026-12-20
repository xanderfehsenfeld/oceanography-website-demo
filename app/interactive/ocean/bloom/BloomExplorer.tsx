"use client";

import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTheme } from "next-themes";



import { blockIndex, describeDefinition, describeTrend, differenceField, formatDayOfYear, startDay, startField } from "@/lib/ocean/bloom";
import { dateRamp, divergingEarlyLate, makeColorScale } from "@/lib/ocean/colormap";
import { NO_DATA } from "@/lib/ocean/encoding";
import { fetchBloomYear } from "@/lib/ocean/fetchers";
import { LAND_FILL_CELLS } from "@/lib/ocean/field-texture";
import { cellIndex, formatLatLng, nearestDataCell, type Cell, type OceanGrid } from "@/lib/ocean/grid";
import { hold } from "@/lib/ocean/held";
import type { BloomManifest, BloomStats, BloomTrend, SurfaceManifest } from "@/lib/ocean/types";
import { mapCamera, numberLists, oneOf, text, useUrlState } from "@/lib/url-state";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import ColorLegend from "@/components/charts/color-legend";
import TimelineStrip from "@/components/charts/timeline-strip";
import ClientFieldMap from "@/components/map/client-field-map";
import { ClientMapViewLoadingSkeleton } from "@/components/map/client-map-view";
import { NO_VALUE } from "@/components/map/deck/field-layer";
import type { LandPanel } from "@/components/map/deck/land/land-overlay";



import ExplorerLayout, { EXPLORER_MAP_HEIGHT } from "../_shared/ExplorerLayout";
import MapLegend from "../_shared/MapLegend";
import PinList from "../_shared/PinList";
import { PIN_COLOR_VARS, PIN_COLORS, usePins } from "../_shared/pins";
import TimeDock from "../_shared/TimeDock";
import { useMonthClock } from "../_shared/useMonthClock";
import { useOcean } from "../_shared/useOcean";
import { useReducedMotion } from "../_shared/useReducedMotion";
import { useYearFiles } from "../_shared/useYearFiles";
import DateLegend from "./DateLegend";
import ModelNote from "./ModelNote";
import PinSeries from "./PinSeries";


const VIEWS = ["date", "diff"] as const
type View = (typeof VIEWS)[number]

const URL_STATE = {
  year: text("y", /^\d{4}$/),
  view: oneOf("v", VIEWS, "date"),
  /** lat, lng, zoom */
  camera: mapCamera("c"),
  /** lat, lng of each pin */
  pins: numberLists("p", 2),
}

// 2019: an early year inside the Salish Sea and a late one on the inner
// shelf, so the first map shows that the dates differ from place to place
const DEFAULT_YEAR = 2019
// The shelf and the Salish Sea across a wide map
const DEFAULT_CAMERA = [47.7, -124.1, 7]
/**
 * The region whose median start is the line in the time strip and the chart
 * under the map: inside the Salish Sea, where the rule for a start is
 * steadiest
 */
const CHART_REGION = "pugetsound"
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

/** "3.2 days earlier ± 9.1": a trend per decade, short enough for a table. */
function shortTrend(t: BloomTrend): string {
  if (t.slope === null || t.ci95 === null) return "too few years"
  const fmt = (v: number) => (v < 10 ? v.toFixed(1) : String(Math.round(v)))
  const perDecade = t.slope * 10
  const size = Math.abs(perDecade)
  const lead =
    size < 0.05
      ? "no change"
      : `${fmt(size)} days ${perDecade < 0 ? "earlier" : "later"}`
  return `${lead} ± ${fmt(t.ci95 * 10)}`
}

const daysWord = (n: number) => `${n} day${n === 1 ? "" : "s"}`

export default function BloomExplorer({ children }: { children: ReactNode }) {
  const { resolvedTheme } = useTheme()
  const isDark = resolvedTheme === "dark"

  const { values: url, set, record, ready } = useUrlState(URL_STATE)
  const reducedMotion = useReducedMotion()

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
    // On arrival the years play, unless the link names one
    autoplay:
      ready && !url.year && !reducedMotion && !!grid && !!files[yearIndex],
  })
  const { playing, goTo, toggle: togglePlay } = clock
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
  // No blend towards a year that hasn't loaded
  const blend = nextField ? clock.blend : 0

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
  // The one region in the time strip and the chart: the others are in the
  // table beside it
  const region = regions?.find((r) => r.id === CHART_REGION) ?? regions?.[0]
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
            ? "Bloom start, compared with usual"
            : "Day the spring bloom starts"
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
        <ToggleGroup
          value={view}
          aria-label="What the map shows"
          className="mt-1.5"
          onValueChange={(v) => set({ view: v as View })}
        >
          <ToggleGroupItem value="date">Start date</ToggleGroupItem>
          <ToggleGroupItem value="diff">Versus usual</ToggleGroupItem>
        </ToggleGroup>
        <ModelNote short />
      </MapLegend>
    ),
    [view, scale, hoverDiff, hoverStart, set]
  )

  const controls = useMemo(
    () => (
      <TimeDock
        label={<Skeleton loading={isLoading && !missing}>{shownYear}</Skeleton>}
        status={
          allLoaded || missing
            ? null
            : `Loading ${loadedYears} of ${files.length || "?"} years`
        }
        playing={playing}
        onTogglePlay={togglePlay}
        onStep={(d) => goTo(shownIndex + d)}
        unit="year"
      >
        <TimelineStrip
          times={times}
          values={stripValues}
          selectedIndex={shownIndex}
          onSelectIndex={goTo}
          label={`Year, with the median bloom start in ${region?.label ?? "the region"} (higher is later)`}
          formatValue={(v) => formatDayOfYear(v)}
          formatTime={(t) => String(new Date(t).getUTCFullYear())}
        />
      </TimeDock>
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- togglePlay changes only with what is listed
    [
      shownIndex,
      shownYear,
      playing,
      isLoading,
      missing,
      allLoaded,
      loadedYears,
      files.length,
      times,
      stripValues,
      region,
      goTo,
    ]
  )

  const readout = useMemo(() => {
    if (!hover) return null
    return {
      lat: hover.lat,
      lng: hover.lng,
      content:
        hover.cell && shownBytes ? (
          <>
            {hoverStart !== null ? (
              <>
                Bloom starts{" "}
                <strong>{formatDayOfYear(hoverStart, shownYear)}</strong>{" "}
                {shownYear}
                <br />
                {hoverDiff !== null && hoverUsual !== null
                  ? hoverDiff === 0
                    ? "The usual day here"
                    : `${daysWord(Math.abs(hoverDiff))} ${hoverDiff < 0 ? "earlier" : "later"} than usual here (${formatDayOfYear(hoverUsual, shownYear, true)})`
                  : "Too few years with a start to say what is usual"}
              </>
            ) : (
              <strong>No bloom start found in {shownYear}</strong>
            )}
            <br />
            <span className="opacity-75">
              {formatLatLng(hover.lat, hover.lng)}
            </span>
          </>
        ) : (
          <>No ocean data here</>
        ),
    }
  }, [hover, shownBytes, hoverStart, hoverDiff, hoverUsual, shownYear])

  // On the map's land when it has room for them, at these places in the
  // panel beside the map when it has not
  const [regionsHome, setRegionsHome] = useState<HTMLElement | null>(null)
  const regionSummary = useMemo(
    () => (
      <div>
        <h3 className="text-lg font-semibold in-data-[placement=land]:text-xs">
          When the bloom started in {shownYear}
        </h3>
        {stats && regions ? (
          <table
            className="mt-2 w-full text-sm in-data-[placement=land]:mt-1 in-data-[placement=land]:text-xs"
            data-testid="region-summary"
          >
            <thead>
              <tr className="border-b text-left text-xs text-[#666666] dark:text-[#9c9c9c]">
                <th scope="col" className="py-1 pr-2 font-normal">
                  Region
                </th>
                <th scope="col" className="py-1 pr-2 font-normal">
                  {shownYear}
                </th>
                <th scope="col" className="py-1 font-normal">
                  Trend per decade
                </th>
              </tr>
            </thead>
            <tbody>
              {regions.map((r) => {
                const s = stats.regions[r.id]
                if (!s) return null
                const day = s.median[shownIndex]
                return (
                  <tr key={r.id} className="border-b last:border-0">
                    <th scope="row" className="py-1 pr-2 text-left font-normal">
                      {r.label}
                    </th>
                    <td className="py-1 pr-2 whitespace-nowrap tabular-nums">
                      {day !== null && day !== undefined ? (
                        <strong>{formatDayOfYear(day, shownYear, true)}</strong>
                      ) : (
                        "no start"
                      )}
                    </td>
                    <td className="py-1 tabular-nums">{shortTrend(s.trend)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        ) : (
          <p className="mt-2 text-sm">
            {missing ? "No regional data." : "Loading regional dates…"}
          </p>
        )}
        <p className="mt-1 text-xs text-[#666666] in-data-[placement=land]:hidden dark:text-[#9c9c9c]">
          The median start of each region&rsquo;s grid cells in the model, and
          the straight-line trend through the years with its 95% confidence
          interval. A trend smaller than its ± cannot be told apart from no
          trend.
        </p>
      </div>
    ),
    // the panel's own list: what any part of it shows
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      regionStats,
      stats,
      shownIndex,
      shownYear,
      region,
      regions,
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
    ]
  )

  const panel = useMemo(() => {
    const seriesStart = surface ? Date.parse(`${surface.start}T00:00:00Z`) : 0

    return (
      <section className="not-prose space-y-4" aria-label="Investigate">
        <div ref={setRegionsHome} />

        {regionStats && (
          <div>
            <p className="mt-1 text-sm" data-testid="trend-summary">
              <strong>Is it getting earlier in {region?.label}?</strong>{" "}
              {describeTrend(regionStats.trend)}
            </p>
          </div>
        )}

        {manifest && (
          <p className="text-sm" data-testid="definition">
            <strong>What &ldquo;starts&rdquo; means here:</strong>{" "}
            {describeDefinition(manifest.definition)}.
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
  ])

  const landPanels = useMemo<LandPanel[]>(
    () => [
      {
        id: "regionSummary",
        content: regionSummary,
        home: regionsHome,
        size: { width: 290, height: 200 },
        narrow: 236,
      },
    ],
    [regionSummary, regionsHome]
  )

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
      <ExplorerLayout
        className={PIN_COLOR_VARS}
        panel={panel}
        map={
          // The camera in the link is only read when the map is created
          ready ? (
            <ClientFieldMap
              initialLat={camera[0]}
              initialLong={camera[1]}
              zoom={camera[2]}
              heightClassName={EXPLORER_MAP_HEIGHT}
              grid={grid}
              values={hold(field)}
              valuesNext={hold(nextField)}
              blend={blend}
              noValue={NO_START}
              scale={scale}
              pins={mapPins}
              onMovePin={move}
              regionBox={null}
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
              landPanels={landPanels}
              readout={readout}
              controls={controls}
            />
          ) : (
            <ClientMapViewLoadingSkeleton />
          )
        }
      >
        {children}
      </ExplorerLayout>
    </>
  )
}