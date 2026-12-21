"use client"

import {
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { hold } from "@/lib/ocean/held"
import { useTheme } from "next-themes"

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
import { Skeleton } from "@/components/ui/skeleton"
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group"
import ColorLegend from "@/components/charts/color-legend"
import TimeSeriesChart from "@/components/charts/time-series-chart"
import TimelineStrip from "@/components/charts/timeline-strip"
import ClientFieldMap from "@/components/map/client-field-map"
import { ClientMapViewLoadingSkeleton } from "@/components/map/client-map-view"
import type { LandPanel } from "@/components/map/deck/land/land-overlay"

import ExplorerLayout, { EXPLORER_MAP_HEIGHT } from "../_shared/ExplorerLayout"
import MapLegend from "../_shared/MapLegend"
import PinList from "../_shared/PinList"
import { PIN_COLOR_VARS, PIN_COLORS, usePins } from "../_shared/pins"
import TimeDock from "../_shared/TimeDock"
import { useMonthClock } from "../_shared/useMonthClock"
import { monthLabel, useOcean } from "../_shared/useOcean"
import { useReducedMotion } from "../_shared/useReducedMotion"
import { useYearFiles } from "../_shared/useYearFiles"
import BiasNote from "./BiasNote"
import { formatKm2, monthIndex, monthKey } from "./months"

const THRESHOLDS = ["2", "3", "5"] as const
type Threshold = (typeof THRESHOLDS)[number]

const URL_STATE = {
  month: text("t", /^\d{4}-\d{2}$/),
  threshold: oneOf("th", THRESHOLDS, "2"),
  /** lat, lng, zoom */
  camera: mapCamera("c"),
  /** lat, lng of each pin */
  pins: numberLists("p", 2),
}

// August 2021: the summer of the heat dome, and the widest low-oxygen area
// in Hood Canal in this record
const DEFAULT_MONTH = "2021-08"
// The shelf and the Salish Sea across a wide map
const DEFAULT_CAMERA = [47.6, -124.9, 7]
const OXYGEN_RANGE: [number, number] = [0, 10]
/** Playback: how long each month takes. Frames in between are blends. */
const MONTH_MS = 600
/** Decoded months kept ready for the map (2.5 MB each) */
const FIELD_CACHE = 6

/** The region whose low-oxygen area is the line in the time strip */
const STRIP_REGION = "shelf"
const STRIP_REGION_NAME = "Washington and Oregon shelf"

const fmtOxygen = (v: number) => `${v.toFixed(2)} mg/L`

export default function HypoxiaExplorer({ children }: { children: ReactNode }) {
  const { resolvedTheme } = useTheme()
  const isDark = resolvedTheme === "dark"

  const { values: url, set, record, ready } = useUrlState(URL_STATE)
  const reducedMotion = useReducedMotion()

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

  // While playing, the clock's playhead (a fractional month) is the time;
  // paused, the month in the URL is.
  const onMonth = useCallback(
    (m: number) => set({ month: monthKey(startYear, m) }),
    [set, startYear]
  )
  const clock = useMonthClock({
    month,
    monthCount,
    monthMs: MONTH_MS,
    onChange: onMonth,
    // On arrival the months play, unless the link names one
    autoplay: ready && !url.month && !reducedMotion && years.some(Boolean),
  })
  const { playing, shownMonth, baseMonth, goTo, toggle: togglePlay } = clock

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

  const field = useMemo(() => fieldFor(baseMonth), [fieldFor, baseMonth])
  const nextField = useMemo(
    () =>
      playing && baseMonth + 1 < monthCount ? fieldFor(baseMonth + 1) : null,
    [fieldFor, playing, baseMonth, monthCount]
  )
  // No blend towards a month that hasn't loaded
  const blend = nextField ? clock.blend : 0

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
  // The one line in the time strip: the shelf, where low oxygen comes and
  // goes with the seasons
  const stripSeries = areas?.regions[STRIP_REGION]?.below[threshold]

  const times = useMemo(
    () =>
      Array.from({ length: monthCount }, (_, i) => Date.UTC(startYear, i, 15)),
    [monthCount, startYear]
  )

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
      <MapLegend title="Oxygen at the sea floor">
        <ColorLegend
          scale={scale}
          units="mg/L"
          format={(v) => v.toFixed(0)}
          marker={hoverValue}
          marks={[thresholdValue]}
        />
        <div
          className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px]"
          data-testid="threshold-key"
        >
          <span
            aria-hidden
            className="inline-block h-3 w-5 rounded-[2px] border-[1.5px] border-white outline outline-1 outline-black"
            style={{
              background: `repeating-linear-gradient(135deg, ${scale.interpolate(0.12)} 0 3px, #fff 3px 4px)`,
            }}
          />
          <span id="threshold-label">Low: below</span>
          <ToggleGroup
            value={threshold}
            aria-labelledby="threshold-label"
            onValueChange={(v) => set({ threshold: v as Threshold })}
          >
            {THRESHOLDS.map((t) => (
              <ToggleGroupItem key={t} value={t} aria-label={`${t} mg/L`}>
                {t}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          mg/L
        </div>
      </MapLegend>
    ),
    [scale, hoverValue, thresholdValue, threshold, set]
  )

  const controls = useMemo(
    () => (
      <TimeDock
        label={
          <Skeleton loading={isLoading && !missing}>
            {monthLabel(startYear, shownMonth)}
          </Skeleton>
        }
        status={
          allLoaded || missing
            ? null
            : `Loading ${loadedYears} of ${years.length || "?"} years`
        }
        playing={playing}
        onTogglePlay={togglePlay}
        onStep={(d) => goTo(shownMonth + d)}
        unit="month"
      >
        <TimelineStrip
          times={times}
          values={stripSeries}
          selectedIndex={shownMonth}
          onSelectIndex={goTo}
          label={`Month, with the area of the ${STRIP_REGION_NAME} below ${threshold} mg/L`}
          formatValue={formatKm2}
          formatTime={(t) => {
            const d = new Date(t)
            return monthLabel(d.getUTCFullYear(), d.getUTCMonth())
          }}
        />
      </TimeDock>
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- togglePlay changes only with what is listed
    [
      threshold,
      shownMonth,
      playing,
      isLoading,
      missing,
      allLoaded,
      loadedYears,
      years.length,
      times,
      stripSeries,
      startYear,
      goTo,
    ]
  )

  const readout = useMemo(() => {
    // Nothing over land: a card there would only be in the way
    if (!hover || hoverValue === null || hoverValue !== hoverValue) return null
    return {
      lat: hover.lat,
      lng: hover.lng,
      content: (
        <>
          <strong>{fmtOxygen(hoverValue)}</strong> (
          {hoverValue < thresholdValue ? "below" : "not below"} {threshold}{" "}
          mg/L)
          <br />
          {monthLabel(startYear, shownMonth)}
          {hoverDepth !== null && hoverDepth === hoverDepth && (
            <>, sea floor {Math.round(hoverDepth)} m down</>
          )}
          <br />
          <span className="opacity-75">
            {formatLatLng(hover.lat, hover.lng)}
          </span>
        </>
      ),
    }
  }, [
    hover,
    hoverValue,
    hoverDepth,
    thresholdValue,
    threshold,
    startYear,
    shownMonth,
  ])

  // The table and the chart are land panels: on the map's land when it has
  // room for them, in the panel under the map (at these two elements) when
  // it has not
  const [areasHome, setAreasHome] = useState<HTMLElement | null>(null)
  const [chartHome, setChartHome] = useState<HTMLElement | null>(null)

  const areaSummary = useMemo(
    () => (
      <div>
        <h3 className="text-lg font-semibold in-data-[placement=land]:text-xs">
          Sea floor below {threshold} mg/L in{" "}
          {monthLabel(startYear, shownMonth)}
        </h3>
        {areas && regions ? (
          <table
            className="mt-2 w-full text-sm in-data-[placement=land]:mt-1 in-data-[placement=land]:text-xs"
            data-testid="area-summary"
          >
            <tbody>
              {regions
                .filter((r) => r.id !== "all")
                .map((r) => {
                  const region = areas.regions[r.id]
                  const now = region?.below[threshold]?.[shownMonth]
                  if (!region || now === undefined) return null
                  const share = now / region.totalKm2
                  return (
                    <tr key={r.id} className="border-b last:border-0">
                      <th scope="row" className="py-1 pr-2 text-left font-normal">
                        {r.label}
                      </th>
                      <td className="py-1 pr-2 text-right tabular-nums">
                        {formatKm2(now)}
                      </td>
                      <td className="w-1/3 py-1">
                        <div
                          className="flex items-center gap-1.5"
                          title={`${Math.round(100 * share)}% of its ${formatKm2(region.totalKm2)}`}
                        >
                          <div className="h-2 flex-1 rounded-sm bg-foreground/10">
                            <div
                              className="h-2 rounded-sm bg-[var(--pin-1)]"
                              style={{ width: `${100 * share}%` }}
                            />
                          </div>
                          <span className="w-9 text-right text-xs tabular-nums">
                            {Math.round(100 * share)}%
                          </span>
                        </div>
                      </td>
                    </tr>
                  )
                })}
            </tbody>
          </table>
        ) : (
          <p className="mt-2 text-sm">
            {missing ? "No area data." : "Loading areas…"}
          </p>
        )}
        <p className="mt-1 text-xs text-[#666666] in-data-[placement=land]:hidden dark:text-[#9c9c9c]">
          Area, and the share of each region&rsquo;s sea floor. The line in
          the time strip on the map is the {STRIP_REGION_NAME}.
        </p>
      </div>
    ),
    [areas, regions, startYear, threshold, shownMonth, missing]
  )

  const pinChart = useMemo(
    () =>
      pins.length > 0 && (
      <div>
        <p className="mb-1 text-sm font-medium in-data-[placement=land]:text-xs">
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
      ),
    [
      threshold,
      thresholdValue,
      shownMonth,
      monthCount,
      times,
      pins,
      pinSeries,
      allLoaded,
      goTo,
    ]
  )

  const panel = useMemo(
    () => (
      <section className="not-prose space-y-4" aria-label="Investigate">
        <div ref={setAreasHome} />
        <BiasNote />
        <PinList pins={pins} onRemove={remove} />
        <div ref={setChartHome} />
      </section>
    ),
    [pins, remove]
  )

  const landPanels = useMemo<LandPanel[]>(
    () => [
      {
        id: "areas",
        content: areaSummary,
        home: areasHome,
        size: { width: 246, height: 215 },
        narrow: 204,
      },
      ...(pinChart
        ? [
            {
              id: "pin-chart",
              content: pinChart,
              home: chartHome,
              size: { width: 300, height: 290 },
              narrow: 246,
            },
          ]
        : []),
    ],
    [areaSummary, pinChart, areasHome, chartHome]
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
              contour={contour}
              scale={scale}
              // Bottom oxygen: drawn on the sea floor it was computed for
              surface="sea-floor"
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
