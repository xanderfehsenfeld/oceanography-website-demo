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

import { makeColorScale, reversed, sequential } from "@/lib/ocean/colormap"
import { decodeTable, NO_DATA } from "@/lib/ocean/encoding"
import { fetchHypoxiaYear } from "@/lib/ocean/fetchers"
import { LAND_FILL_CELLS } from "@/lib/ocean/field-texture"
import {
  cellIndex,
  formatLatLng,
  nearestDataCell,
  type Cell,
  type OceanGrid,
} from "@/lib/ocean/grid"
import type { HypoxiaAreas, HypoxiaManifest } from "@/lib/ocean/types"
import { mapCamera, numberLists, oneOf, text, useUrlState } from "@/lib/url-state"
import ColorLegend from "@/components/charts/color-legend"
import TimeSeriesChart, {
  type ChartSeries,
} from "@/components/charts/time-series-chart"
import TimelineStrip from "@/components/charts/timeline-strip"
import ClientFieldMap from "@/components/map/client-field-map"
import { ClientMapViewLoadingSkeleton } from "@/components/map/client-map-view"

import MapLegend from "../_shared/MapLegend"
import PanelButton from "../_shared/PanelButton"
import PinList from "../_shared/PinList"
import { PIN_COLOR_VARS, PIN_COLORS, usePins } from "../_shared/pins"
import { monthLabel, useOcean } from "../_shared/useOcean"
import { useYearFiles } from "../_shared/useYearFiles"
import BiasNote from "./BiasNote"
import {
  formatKm2,
  monthIndex,
  monthKey,
  SHORT_MONTHS,
  splitByYear,
} from "./months"

const THRESHOLDS = ["2", "3", "5"] as const
type Threshold = (typeof THRESHOLDS)[number]

const URL_STATE = {
  month: text("t", /^\d{4}-\d{2}$/),
  threshold: oneOf("th", THRESHOLDS, "2"),
  region: text("region", /^[a-z]+$/, "shelf"),
  chart: oneOf("chart", ["timeline", "years"] as const, "timeline"),
  /** lat, lng, zoom */
  camera: mapCamera("c"),
  /** lat, lng of each pin */
  pins: numberLists("p", 2),
}

// August 2021: the summer of the heat dome, and the widest low-oxygen area
// in Hood Canal in this record
const DEFAULT_MONTH = "2021-08"
const DEFAULT_CAMERA = [47.6, -124.9, 7]
const OXYGEN_RANGE: [number, number] = [0, 10]
/** Playback: how long each month takes. Frames in between are blends. */
const MONTH_MS = 600
/** Decoded months kept ready for the map (2.5 MB each) */
const FIELD_CACHE = 6

/** Dummy dates for the compare-years chart: only the month matters. */
const YEAR_AXIS = Array.from({ length: 12 }, (_, m) => Date.UTC(2001, m, 15))

const fmtOxygen = (v: number) => `${v.toFixed(2)} mg/L`

export default function HypoxiaExplorer({ children }: { children: ReactNode }) {
  const { resolvedTheme } = useTheme()
  const isDark = resolvedTheme === "dark"

  const { values: url, set, record, ready } = useUrlState(URL_STATE)

  const { data: grid, error: gridError } = useOcean<OceanGrid>([
    "ocean",
    "grid",
  ])
  const { data: manifest, error: manifestError } = useOcean<HypoxiaManifest>([
    "ocean",
    "hypoxia-manifest",
  ])
  const { data: areas, error: areasError } = useOcean<HypoxiaAreas>([
    "ocean",
    "hypoxia-areas",
  ])
  const { data: depth } = useOcean<Uint8Array>(["ocean", "hypoxia-depth"])
  // Every month, requested as soon as the manifest is in: after that,
  // moving through time never waits on the network.
  const { years, failed } = useYearFiles(
    manifest?.oxygen.files.length ?? 0,
    fetchHypoxiaYear
  )

  const monthCount = manifest?.monthCount ?? 132
  const startYear = manifest?.start.year ?? 2014
  const cells = grid ? grid.rows * grid.cols : 0
  const threshold = url.threshold
  const thresholdValue = Number(threshold)

  const month =
    monthIndex(url.month, startYear, monthCount) ??
    monthIndex(DEFAULT_MONTH, startYear, monthCount) ??
    0

  // While playing, the playhead (a fractional month) is the clock; paused,
  // the month in the URL is.
  const [playhead, setPlayhead] = useState<number | null>(null)
  const playheadRef = useRef(0)
  const playing = playhead !== null
  const shownMonth = playing
    ? Math.min(monthCount - 1, Math.round(playhead))
    : month

  const goTo = useCallback(
    (index: number) => {
      setPlayhead(null)
      set({
        month: monthKey(
          startYear,
          Math.min(monthCount - 1, Math.max(0, index))
        ),
      })
    },
    [set, startYear, monthCount]
  )

  useEffect(() => {
    if (!playing) return
    let last = performance.now()
    let frame = requestAnimationFrame(function tick(now) {
      // A long gap (a hidden tab) shouldn't skip months
      const next = playheadRef.current + Math.min(100, now - last) / MONTH_MS
      last = now
      if (next >= monthCount - 1) {
        goTo(monthCount - 1)
        return
      }
      playheadRef.current = next
      setPlayhead(next)
      frame = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(frame)
  }, [playing, monthCount, goTo])

  const togglePlay = () => {
    if (playing) return goTo(shownMonth)
    playheadRef.current = month >= monthCount - 1 ? 0 : month
    setPlayhead(playheadRef.current)
  }

  // ------------------------------------------------------------- fields

  const table = useMemo(
    () => manifest && decodeTable(manifest.oxygen.encoding),
    [manifest]
  )
  const depthTable = useMemo(
    () => manifest && decodeTable(manifest.depth.encoding),
    [manifest]
  )

  const bytesFor = useCallback(
    (m: number) => {
      const file = years[Math.floor(m / 12)]
      return file && cells
        ? file.subarray((m % 12) * cells, ((m % 12) + 1) * cells)
        : null
    },
    [years, cells]
  )

  // Decoded months, so the same array is handed to the map each time a month
  // is shown: the field layer then knows it is already on the GPU.
  const fieldCache = useRef(new Map<number, Float32Array>())
  useEffect(() => fieldCache.current.clear(), [table, cells])
  const fieldFor = useCallback(
    (m: number): Float32Array | null => {
      const cache = fieldCache.current
      const cached = cache.get(m)
      if (cached) return cached
      const bytes = bytesFor(m)
      if (!bytes || !table) return null
      const out = new Float32Array(bytes.length)
      for (let i = 0; i < bytes.length; i++) out[i] = table[bytes[i]]
      if (cache.size >= FIELD_CACHE) cache.delete(cache.keys().next().value!)
      cache.set(m, out)
      return out
    },
    [bytesFor, table]
  )

  const baseMonth = playing
    ? Math.min(monthCount - 1, Math.floor(playhead))
    : month
  const field = useMemo(() => fieldFor(baseMonth), [fieldFor, baseMonth])
  const nextField = useMemo(
    () =>
      playing && baseMonth + 1 < monthCount ? fieldFor(baseMonth + 1) : null,
    [fieldFor, playing, baseMonth, monthCount]
  )
  const blend = playing && nextField ? playhead - baseMonth : 0

  const scale = useMemo(
    () => makeColorScale(reversed(sequential("oranges")), OXYGEN_RANGE),
    []
  )
  const contour = useMemo(
    () => ({ threshold: thresholdValue, hatch: true }),
    [thresholdValue]
  )

  // ------------------------------------------------------- hover and pins

  const hasData = useCallback(
    (cell: Cell) =>
      !!grid && !!depth && depth[cellIndex(grid, cell)] !== NO_DATA,
    [grid, depth]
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
    if (pinsRestored.current || !ready || !grid || !depth) return
    pinsRestored.current = true
    for (const [lat, lng] of url.pins) add(lat, lng)
  }, [ready, grid, depth, url.pins, add])
  useEffect(() => {
    if (pinsRestored.current) record({ pins: pins.map((p) => [p.lat, p.lng]) })
  }, [pins, record])

  const hoverIndex = hover?.cell && grid ? cellIndex(grid, hover.cell) : null
  const shownBytes = bytesFor(shownMonth)
  const hoverValue =
    hoverIndex !== null && shownBytes && table
      ? table[shownBytes[hoverIndex]]
      : null
  const hoverDepth =
    hoverIndex !== null && depth && depthTable
      ? depthTable[depth[hoverIndex]]
      : null

  // ------------------------------------------------------------- series

  const regions = manifest?.regions
  const region = regions?.find((r) => r.id === url.region) ?? regions?.[0]
  const regionAreas = region && areas?.regions[region.id]
  const areaSeries = regionAreas?.below[threshold]

  const times = useMemo(
    () =>
      Array.from({ length: monthCount }, (_, i) => Date.UTC(startYear, i, 15)),
    [monthCount, startYear]
  )
  const selectedYear = Math.floor(shownMonth / 12)

  const pinSeries = useMemo(() => {
    if (!grid || !table) return []
    return pins.map((p) => {
      const i = cellIndex(grid, p)
      const values = new Float32Array(monthCount).fill(NaN)
      for (let m = 0; m < monthCount; m++) {
        const bytes = bytesFor(m)
        if (bytes) values[m] = table[bytes[i]]
      }
      return { pin: p, values }
    })
  }, [grid, table, pins, monthCount, bytesFor])

  const loadedYears = years.filter(Boolean).length
  const allLoaded = years.length > 0 && loadedYears === years.length
  const missing = manifestError || areasError || gridError
  const isLoading = !grid || !field

  // The panels below are built with useMemo so that playback, which
  // re-renders this component on every frame to move the blend, doesn't
  // re-render them until the month (or something they show) changes.

  const legend = useMemo(
    () => (
      <MapLegend title="Bottom dissolved oxygen">
        <ColorLegend
          scale={scale}
          units="mg/L"
          format={(v) => v.toFixed(0)}
          marker={hoverValue}
          marks={[thresholdValue]}
        />
        <div
          className="mt-1.5 flex items-center gap-1.5 text-[11px]"
          data-testid="threshold-key"
        >
          <span
            aria-hidden
            className="inline-block h-3 w-5 rounded-[2px] border-[1.5px] border-white outline outline-1 outline-black"
            style={{
              background: `repeating-linear-gradient(135deg, ${scale.interpolate(0.12)} 0 3px, #fff 3px 4px)`,
            }}
          />
          Below {threshold} mg/L: outlined and hatched
        </div>
        <BiasNote short />
      </MapLegend>
    ),
    [scale, hoverValue, thresholdValue, threshold]
  )

  const controls = useMemo(
    () => (
      <div className={isDark ? "" : "dark"}>
        <div
          className="flex flex-col gap-2 border bg-background p-3 text-foreground"
          onPointerMove={(e) => e.stopPropagation()}
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs" id="threshold-label">
              Low oxygen is below
            </span>
            <SegmentedControl.Root
              size="1"
              value={threshold}
              aria-labelledby="threshold-label"
              onValueChange={(v) => set({ threshold: v as Threshold })}
            >
              {THRESHOLDS.map((t) => (
                <SegmentedControl.Item key={t} value={t}>
                  {t} mg/L
                </SegmentedControl.Item>
              ))}
            </SegmentedControl.Root>
            <div className="ml-auto flex items-center gap-1">
              <PanelButton
                aria-label="Previous month"
                onClick={() => goTo(shownMonth - 1)}
              >
                <FaChevronLeft />
              </PanelButton>
              <PanelButton
                aria-label={playing ? "Pause" : "Play through the months"}
                onClick={togglePlay}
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
          <div className="flex items-baseline justify-between gap-2">
            <Skeleton loading={isLoading && !missing}>
              <strong className="text-sm" data-testid="month-label">
                {monthLabel(startYear, shownMonth)}
              </strong>
            </Skeleton>
            <span className="text-xs opacity-80">
              {allLoaded || missing
                ? "Monthly mean oxygen in the water just above the sea floor"
                : `Loading months… ${loadedYears} of ${years.length || "?"} years`}
            </span>
          </div>
          <TimelineStrip
            times={times}
            values={areaSeries}
            selectedIndex={shownMonth}
            onSelectIndex={goTo}
            label={`Month, with the area below ${threshold} mg/L in ${region?.label ?? "the region"}`}
            formatValue={formatKm2}
            formatTime={(t) => {
              const d = new Date(t)
              return monthLabel(d.getUTCFullYear(), d.getUTCMonth())
            }}
          />
          <p className="text-xs opacity-80">
            Line: area of {region?.label ?? "the region"} below {threshold} mg/L
            {areaSeries && (
              <>
                , <strong>{formatKm2(areaSeries[shownMonth])}</strong> this
                month
              </>
            )}
          </p>
          <p
            className="min-h-[2.5em] text-xs tabular-nums"
            data-testid="readout"
          >
            {hover && hoverValue !== null && hoverValue === hoverValue ? (
              <>
                {formatLatLng(hover.lat, hover.lng)}
                {hoverDepth !== null && hoverDepth === hoverDepth && (
                  <>, sea floor about {Math.round(hoverDepth)} m down</>
                )}
                : <strong>{fmtOxygen(hoverValue)}</strong> in{" "}
                {monthLabel(startYear, shownMonth)} (
                {hoverValue < thresholdValue ? "below" : "not below"}{" "}
                {threshold} mg/L)
              </>
            ) : hover ? (
              <>{formatLatLng(hover.lat, hover.lng)}: no ocean data here</>
            ) : (
              <>Hover over the water to read values.</>
            )}
          </p>
        </div>
      </div>
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- togglePlay and the other handlers change only with what is listed
    [
      isDark,
      threshold,
      thresholdValue,
      shownMonth,
      playing,
      isLoading,
      missing,
      allLoaded,
      loadedYears,
      years.length,
      times,
      areaSeries,
      region,
      hover,
      hoverValue,
      hoverDepth,
      startYear,
      goTo,
      set,
    ]
  )

  const panel = useMemo(() => {
    const compare = url.chart === "years"
    const chartSeries: ChartSeries[] = !areaSeries
      ? []
      : compare
        ? splitByYear(areaSeries, startYear)
            .map((y, i) => ({
              id: `year-${y.year}`,
              label: String(y.year),
              values: y.values,
              hideFromLegend: true,
              ...(i === selectedYear
                ? { color: "var(--pin-1)", width: 3 }
                : { color: "var(--year-line)", width: 1.25 }),
            }))
            // the chosen year is drawn last, on top of the others
            .sort((a, b) => a.width - b.width)
        : [
            {
              id: "area",
              label: `Below ${threshold} mg/L`,
              color: "var(--pin-1)",
              values: areaSeries,
            },
          ]
    const now = areaSeries?.[shownMonth]

    return (
      <section className="not-prose mb-6 space-y-3" aria-label="Investigate">
        <h3 className="text-lg font-semibold">Low-oxygen area</h3>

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

        <p className="text-sm" data-testid="area-summary">
          {now !== undefined && regionAreas && region ? (
            <>
              In <strong>{monthLabel(startYear, shownMonth)}</strong>,{" "}
              <strong>{formatKm2(now)}</strong> of the sea floor in{" "}
              {region.id === "all" ? "the whole map" : region.label} (
              {Math.round((100 * now) / regionAreas.totalKm2)}% of its{" "}
              {formatKm2(regionAreas.totalKm2)}) had oxygen below {threshold}{" "}
              mg/L in the model.
            </>
          ) : missing ? (
            <>No area data.</>
          ) : (
            <>Loading areas…</>
          )}
        </p>

        <div>
          <div className="mb-1 flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium">
              Area below {threshold} mg/L, km²
            </span>
            <SegmentedControl.Root
              size="1"
              value={url.chart}
              onValueChange={(v) => set({ chart: v as "timeline" | "years" })}
            >
              <SegmentedControl.Item value="timeline">
                All months
              </SegmentedControl.Item>
              <SegmentedControl.Item value="years">
                Compare years
              </SegmentedControl.Item>
            </SegmentedControl.Root>
            {compare && (
              <Select.Root
                value={String(selectedYear)}
                onValueChange={(y) => goTo(Number(y) * 12 + (shownMonth % 12))}
                size="1"
              >
                <Select.Trigger aria-label="Year to emphasise" />
                <Select.Content>
                  {Array.from(
                    { length: Math.ceil(monthCount / 12) },
                    (_, i) => (
                      <Select.Item key={i} value={String(i)}>
                        {startYear + i}
                      </Select.Item>
                    )
                  )}
                </Select.Content>
              </Select.Root>
            )}
          </div>
          {chartSeries.length === 0 ? null : compare ? (
            <>
              <TimeSeriesChart
                key="years"
                times={YEAR_AXIS}
                series={chartSeries}
                selectedIndex={shownMonth % 12}
                onSelectIndex={(m) => goTo(selectedYear * 12 + m)}
                formatValue={(v) => Math.round(v).toLocaleString("en-US")}
                formatTime={(t) =>
                  `${SHORT_MONTHS[new Date(t).getUTCMonth()]}, km²`
                }
                formatTick={(t) => SHORT_MONTHS[t.getUTCMonth()]}
                baseline={0}
                height={230}
                label={`Area below ${threshold} mg/L by month of the year, one line per year, ${startYear + selectedYear} emphasised`}
              />
              <p className="mt-1 text-xs text-[#666666] dark:text-[#9c9c9c]">
                One line per year;{" "}
                <strong className="text-[var(--pin-1)]">
                  the thick line is {startYear + selectedYear}
                </strong>
                . Click to choose a month.
              </p>
            </>
          ) : (
            <TimeSeriesChart
              key="timeline"
              times={times}
              series={chartSeries}
              selectedIndex={shownMonth}
              onSelectIndex={goTo}
              formatValue={(v) => Math.round(v).toLocaleString("en-US")}
              formatTime={(t) => {
                const d = new Date(t)
                return monthLabel(d.getUTCFullYear(), d.getUTCMonth())
              }}
              baseline={0}
              height={230}
              label={`Area below ${threshold} mg/L by month, km², ${region?.label}`}
              csvName={`low-oxygen-area-${region?.id}-below-${threshold}mgL`}
            />
          )}
        </div>

        <BiasNote />

        <PinList pins={pins} onRemove={remove} />
        {pins.length > 0 && (
          <div>
            <p className="mb-1 text-sm font-medium">
              Bottom oxygen at the pins, mg/L
              {!allLoaded && " (loading…)"}
            </p>
            <TimeSeriesChart
              times={times}
              series={[
                // a second entry makes the chart show its legend for one pin
                {
                  id: "threshold",
                  label: `${threshold} mg/L`,
                  color: "var(--area-line)",
                  values: new Float32Array(monthCount).fill(thresholdValue),
                  dashed: true,
                  width: 1.25,
                },
                ...pinSeries.map((s) => ({
                  id: `pin-${s.pin.id}`,
                  label: `Pin ${s.pin.slot + 1}`,
                  color: `var(--pin-${s.pin.slot})`,
                  values: s.values,
                })),
              ]}
              selectedIndex={shownMonth}
              onSelectIndex={goTo}
              formatValue={(v) => v.toFixed(2)}
              formatTime={(t) => {
                const d = new Date(t)
                return monthLabel(d.getUTCFullYear(), d.getUTCMonth())
              }}
              baseline={0}
              label="Bottom oxygen at the pinned points by month, mg/L"
              csvName="bottom-oxygen-at-pins"
            />
          </div>
        )}
      </section>
    )
  }, [
    url.chart,
    areaSeries,
    startYear,
    selectedYear,
    threshold,
    thresholdValue,
    shownMonth,
    region,
    regions,
    regionAreas,
    missing,
    monthCount,
    times,
    pins,
    pinSeries,
    allLoaded,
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
              <strong>The bottom-oxygen data isn&rsquo;t available.</strong>{" "}
              {manifestError || areasError
                ? "The files for this page (hypoxia/manifest.json and the monthly maps) could not be loaded; they may not have been published yet."
                : "The model grid (grid.json) could not be loaded."}{" "}
              The map and the explanation below still work.
            </>
          ) : (
            <>
              {failed} of {years.length} years of monthly maps could not be
              loaded; those months show no oxygen on the map.
            </>
          )}
        </p>
      )}
      <div
        className={`gap-4 lg:flex ${PIN_COLOR_VARS} [--year-line:#b0b0b0] dark:[--year-line:#5e5e5e]`}
      >
        {/* The camera in the link is only read when the map is created */}
        {ready ? (
          <ClientFieldMap
            initialLat={camera[0]}
            initialLong={camera[1]}
            zoom={camera[2]}
            grid={grid}
            values={field}
            valuesNext={nextField}
            blend={blend}
            contour={contour}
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
