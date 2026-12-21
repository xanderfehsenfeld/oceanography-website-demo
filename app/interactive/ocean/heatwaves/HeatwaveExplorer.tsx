"use client";

import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTheme } from "next-themes";



import { colorFor, divergingBlueRed, makeColorScale, sequential } from "@/lib/ocean/colormap";
import { decodeTable } from "@/lib/ocean/encoding";
import { fetchSstAnomalyYear } from "@/lib/ocean/fetchers";
import { LAND_FILL_CELLS } from "@/lib/ocean/field-texture";
import { cellIndex, formatLatLng, nearestDataCell, type Cell, type OceanGrid } from "@/lib/ocean/grid";
import { hold } from "@/lib/ocean/held";
import type { SstAnomalyManifest } from "@/lib/ocean/types";
import { mapCamera, numberLists, oneOf, text, useUrlState } from "@/lib/url-state";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import ColorLegend from "@/components/charts/color-legend";
import MonthMatrix from "@/components/charts/month-matrix";
import TimeSeriesChart from "@/components/charts/time-series-chart";
import TimelineStrip from "@/components/charts/timeline-strip";
import ClientFieldMap from "@/components/map/client-field-map";
import { ClientMapViewLoadingSkeleton } from "@/components/map/client-map-view";
import type { LandPanel } from "@/components/map/deck/land/land-overlay";



import ExplorerLayout, { EXPLORER_MAP_HEIGHT } from "../_shared/ExplorerLayout";
import MapLegend from "../_shared/MapLegend";
import PinList from "../_shared/PinList";
import { PIN_COLOR_VARS, PIN_COLORS, usePins } from "../_shared/pins";
import TimeDock from "../_shared/TimeDock";
import { useMonthClock } from "../_shared/useMonthClock";
import { monthLabel, signed, useOcean } from "../_shared/useOcean";
import { useReducedMotion } from "../_shared/useReducedMotion";
import { useYearFiles } from "../_shared/useYearFiles";
import { monthIndex, monthKey } from "../hypoxia/months";


const VIEWS = ["anomaly", "temperature"] as const
type View = (typeof VIEWS)[number]

const URL_STATE = {
  month: text("t", /^\d{4}-\d{2}$/),
  view: oneOf("v", VIEWS, "anomaly"),
  /** lat, lng, zoom */
  camera: mapCamera("c"),
  /** lat, lng of each pin */
  pins: numberLists("p", 2),
}

// February 2015: the Blob at its peak
const DEFAULT_MONTH = "2015-02"
// The open ocean, the shelf and the Salish Sea across a wide map
const DEFAULT_CAMERA = [47.6, -124.9, 7]
const ANOMALY_RANGE: [number, number] = [-3, 3]
const TEMPERATURE_RANGE: [number, number] = [4, 20]
/** Playback: how long each month takes. Frames in between are blends. */
const MONTH_MS = 600
/** Decoded months kept ready for the map */
const FIELD_CACHE = 6

/** The region whose average anomaly is the line in the time strip */
const STRIP_REGION = "all"
const STRIP_REGION_NAME = "whole map"

const fmtAnomaly = (v: number) => `${signed(v)} °C`
const fmtTemp = (v: number) => `${v.toFixed(1)} °C`
const formatMonthTime = (t: number) => {
  const d = new Date(t)
  return monthLabel(d.getUTCFullYear(), d.getUTCMonth())
}

export default function HeatwaveExplorer({
  children,
}: {
  children: ReactNode
}) {
  const { resolvedTheme } = useTheme()
  const isDark = resolvedTheme === "dark"

  const { values: url, set, record, ready } = useUrlState(URL_STATE)
  const reducedMotion = useReducedMotion()

  const { data: grid, error: gridError } = useOcean<OceanGrid>([
    "ocean",
    "grid",
  ])
  const { data: manifest, error: manifestError } = useOcean<SstAnomalyManifest>(
    ["ocean", "sst-manifest"]
  )
  const { data: climatology, error: climatologyError } = useOcean<Uint8Array>([
    "ocean",
    "sst-climatology",
  ])
  // Every month, requested as soon as the manifest is in: after that,
  // moving through time never waits on the network.
  const { years, failed } = useYearFiles(
    manifest?.anomaly.files.length ?? 0,
    fetchSstAnomalyYear
  )

  const monthCount = manifest?.monthCount ?? 132
  const startYear = manifest?.start.year ?? 2014
  const cells = grid ? grid.rows * grid.cols : 0
  const view: View = url.view

  const month =
    monthIndex(url.month, startYear, monthCount) ??
    monthIndex(DEFAULT_MONTH, startYear, monthCount) ??
    0

  const tables = useMemo(
    () =>
      manifest && {
        anomaly: decodeTable(manifest.anomaly.encoding),
        temperature: decodeTable(manifest.climatology.encoding),
      },
    [manifest]
  )

  // ------------------------------------------------------------- fields

  /** anomaly / temperature / normal at one cell for one month */
  const valuesAt = useCallback(
    (m: number, i: number) => {
      const bytes = years[Math.floor(m / 12)]
      if (!tables || !climatology || !bytes) return null
      const anomaly = tables.anomaly[bytes[(m % 12) * cells + i]]
      const normal = tables.temperature[climatology[(m % 12) * cells + i]]
      return { anomaly, normal, temperature: anomaly + normal }
    },
    [tables, climatology, years, cells]
  )

  // Decoded months, so the same array is handed to the map each time a month
  // is shown: the field layer then knows it is already on the GPU.
  const fieldCache = useRef(new Map<number, Float32Array>())
  useEffect(
    () => fieldCache.current.clear(),
    [tables, climatology, cells, view]
  )
  const fieldFor = useCallback(
    (m: number): Float32Array | null => {
      const cache = fieldCache.current
      const cached = cache.get(m)
      if (cached) return cached
      const file = years[Math.floor(m / 12)]
      if (!file || !tables || !climatology || !cells) return null
      const from = (m % 12) * cells
      const out = new Float32Array(cells)
      if (view === "anomaly") {
        for (let i = 0; i < cells; i++) out[i] = tables.anomaly[file[from + i]]
      } else {
        for (let i = 0; i < cells; i++)
          out[i] =
            tables.anomaly[file[from + i]] +
            tables.temperature[climatology[from + i]]
      }
      if (cache.size >= FIELD_CACHE) cache.delete(cache.keys().next().value!)
      cache.set(m, out)
      return out
    },
    [years, tables, climatology, cells, view]
  )

  const dataReady = !!(
    tables &&
    climatology &&
    cells &&
    years[Math.floor(month / 12)]
  )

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
    autoplay: ready && !url.month && !reducedMotion && dataReady,
  })
  const { playing, shownMonth, baseMonth, goTo, toggle: togglePlay } = clock

  const field = useMemo(() => fieldFor(baseMonth), [fieldFor, baseMonth])
  const nextField = useMemo(
    () =>
      playing && baseMonth + 1 < monthCount ? fieldFor(baseMonth + 1) : null,
    [fieldFor, playing, baseMonth, monthCount]
  )
  // No blend towards a month that hasn't loaded
  const blend = nextField ? clock.blend : 0

  const mapScale = useMemo(
    () =>
      view === "anomaly"
        ? makeColorScale(divergingBlueRed(), ANOMALY_RANGE)
        : makeColorScale(sequential("oranges"), TEMPERATURE_RANGE),
    [view]
  )
  const anomalyScale = useMemo(
    () => makeColorScale(divergingBlueRed(), ANOMALY_RANGE),
    []
  )

  // ------------------------------------------------------- hover and pins

  const hasData = useCallback(
    (cell: Cell) =>
      !!grid && !!climatology && climatology[cellIndex(grid, cell)] !== 255,
    [grid, climatology]
  )
  const { pins, add, move, remove } = usePins(grid, hasData)
  const [hover, setHover] = useState<{
    lat: number
    lng: number
    cell: Cell | null
  } | null>(null)
  /** The water cell under (or right beside) a point on the map */
  const cellAt = (at: { lat: number; lng: number }) =>
    grid
      ? nearestDataCell(grid, at.lat, at.lng, hasData, LAND_FILL_CELLS)
      : null

  // Pins in the link are placed once the grid can snap them to water; from
  // then on the link follows the pins.
  const pinsRestored = useRef(false)
  useEffect(() => {
    if (pinsRestored.current || !ready || !grid || !climatology) return
    pinsRestored.current = true
    for (const [lat, lng] of url.pins) add(lat, lng)
  }, [ready, grid, climatology, url.pins, add])
  useEffect(() => {
    if (pinsRestored.current) record({ pins: pins.map((p) => [p.lat, p.lng]) })
  }, [pins, record])

  const hoverValues =
    hover?.cell && grid
      ? valuesAt(shownMonth, cellIndex(grid, hover.cell))
      : null
  const hoverAnomaly = hoverValues?.anomaly ?? null
  const hoverTemperature = hoverValues?.temperature ?? null
  const hoverNormal = hoverValues?.normal ?? null

  // ------------------------------------------------------------- series

  const times = useMemo(
    () =>
      Array.from({ length: monthCount }, (_, i) => Date.UTC(startYear, i, 15)),
    [monthCount, startYear]
  )

  const regionSeries = manifest?.regionSeries
  // The one line in the time strip: the average over the whole map
  const stripSeries = regionSeries?.[STRIP_REGION]

  const pinSeries = useMemo(() => {
    if (!grid) return []
    return pins.map((p) => {
      const i = cellIndex(grid, p)
      const anomaly = new Float32Array(monthCount).fill(NaN)
      const temperature = new Float32Array(monthCount).fill(NaN)
      for (let m = 0; m < monthCount; m++) {
        const v = valuesAt(m, i)
        if (v) {
          anomaly[m] = v.anomaly
          temperature[m] = v.temperature
        }
      }
      return { pin: p, anomaly, temperature }
    })
  }, [grid, pins, monthCount, valuesAt])

  // Which series the month-by-year grid shows: the whole map, or a pin
  const [focus, setFocus] = useState<"area" | number>("area")
  const focusedPin = pinSeries.find((s) => s.pin.id === focus)

  const loadedYears = years.filter(Boolean).length
  const allLoaded = years.length > 0 && loadedYears === years.length
  const missing = manifestError || gridError || climatologyError
  const isLoading = !grid || !field

  // The panels below are built with useMemo so that playback, which
  // re-renders this component on every frame to move the blend, doesn't
  // re-render them until the month (or something they show) changes.

  const legend = useMemo(
    () => (
      <MapLegend
        title={
          view === "anomaly"
            ? "Sea surface temperature, compared with usual"
            : "Sea surface temperature"
        }
      >
        <ColorLegend
          scale={mapScale}
          units="°C"
          format={
            view === "anomaly" ? (v) => signed(v, 0) : (v) => v.toFixed(0)
          }
          marker={view === "anomaly" ? hoverAnomaly : hoverTemperature}
        />
        <ToggleGroup
          value={view}
          aria-label="What the map shows"
          className="mt-1.5"
          onValueChange={(v) => set({ view: v as View })}
        >
          <ToggleGroupItem value="anomaly">Anomaly</ToggleGroupItem>
          <ToggleGroupItem value="temperature">Temperature</ToggleGroupItem>
        </ToggleGroup>
      </MapLegend>
    ),
    [view, mapScale, hoverAnomaly, hoverTemperature, set]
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
          values={stripSeries?.anomaly}
          selectedIndex={shownMonth}
          onSelectIndex={goTo}
          baseline={0}
          label={`Month, with the ${STRIP_REGION_NAME} average temperature anomaly`}
          formatValue={fmtAnomaly}
          formatTime={formatMonthTime}
        />
      </TimeDock>
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- togglePlay changes only with what is listed
    [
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
    if (!hover) return null
    const known = hoverAnomaly !== null && hoverAnomaly === hoverAnomaly
    return {
      lat: hover.lat,
      lng: hover.lng,
      content: known ? (
        <>
          <strong>{fmtAnomaly(hoverAnomaly)}</strong> compared with usual
          <br />
          <strong>{fmtTemp(hoverTemperature!)}</strong>, usually{" "}
          {fmtTemp(hoverNormal!)} in{" "}
          {monthLabel(startYear, shownMonth).split(" ")[0]}
          <br />
          {monthLabel(startYear, shownMonth)}
          <br />
          <span className="opacity-75">
            {formatLatLng(hover.lat, hover.lng)}
          </span>
        </>
      ) : (
        <>No ocean data here</>
      ),
    }
  }, [
    hover,
    hoverAnomaly,
    hoverTemperature,
    hoverNormal,
    startYear,
    shownMonth,
  ])

  // On the map's land when it has room for them, at these places in the
  // panel beside the map when it has not
  const [regionsHome, setRegionsHome] = useState<HTMLElement | null>(null)
  const regionSummary = useMemo(
    () => (
      <div>
        <h3 className="text-lg font-semibold in-data-[placement=land]:text-xs">
          Warmer or cooler than usual in {monthLabel(startYear, shownMonth)}
        </h3>
        {regionSeries && grid ? (
          <table
            className="mt-2 w-full text-sm in-data-[placement=land]:mt-1 in-data-[placement=land]:text-xs"
            data-testid="region-summary"
          >
            <tbody>
              {grid.regions.map((r) => {
                const series = regionSeries[r.id]
                const anomaly = series?.anomaly[shownMonth]
                if (anomaly === undefined || anomaly === null) return null
                return (
                  <tr key={r.id} className="border-b last:border-0">
                    <th scope="row" className="py-1 pr-2 text-left font-normal">
                      {r.label}
                    </th>
                    <td className="py-1 pr-2 text-right whitespace-nowrap tabular-nums">
                      <span
                        aria-hidden
                        className="mr-1.5 inline-block h-3 w-3 rounded-[2px] align-[-1px]"
                        style={{ background: colorFor(anomalyScale, anomaly) }}
                      />
                      <strong>{fmtAnomaly(anomaly)}</strong>
                    </td>
                    <td className="py-1 text-right whitespace-nowrap tabular-nums">
                      {fmtTemp(series.temperature[shownMonth])}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        ) : (
          <p className="mt-2 text-sm">
            {missing ? "No regional data." : "Loading regional averages…"}
          </p>
        )}
        <p className="mt-1 text-xs text-[#666666] in-data-[placement=land]:hidden dark:text-[#9c9c9c]">
          The average anomaly and temperature of each area. The line in the time
          strip on the map is the {STRIP_REGION_NAME}.
        </p>
      </div>
    ),
    // the panel's own list: what any part of it shows
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      regionSeries,
      stripSeries,
      grid,
      anomalyScale,
      startYear,
      shownMonth,
      missing,
      manifest,
      view,
      times,
      pins,
      pinSeries,
      focusedPin,
      allLoaded,
      remove,
      goTo,
    ]
  )
  const [chartHome, setChartHome] = useState<HTMLElement | null>(null)
  const pinChart = useMemo(
    () =>
      pins.length > 0 && (
        <div>
          <p className="mb-1 text-sm font-medium in-data-[placement=land]:text-xs">
            {view === "anomaly"
              ? "Temperature anomaly at the pins, °C"
              : "Surface temperature at the pins, °C"}
            {!allLoaded && " (loading…)"}
          </p>
          <TimeSeriesChart
            times={times}
            series={[
              ...(stripSeries
                ? [
                    {
                      id: "area",
                      label: "Whole map average",
                      color: "var(--area-line)",
                      values: stripSeries[view],
                      dashed: true,
                      width: 1.25,
                    },
                  ]
                : []),
              ...pinSeries.map((s) => ({
                id: `pin-${s.pin.id}`,
                label: `Pin ${s.pin.slot + 1}`,
                color: `var(--pin-${s.pin.slot})`,
                values: s[view],
              })),
            ]}
            selectedIndex={shownMonth}
            onSelectIndex={goTo}
            formatValue={
              view === "anomaly" ? (v) => signed(v) : (v) => v.toFixed(1)
            }
            formatTime={formatMonthTime}
            baseline={view === "anomaly" ? 0 : undefined}
            label={`${view === "anomaly" ? "Temperature anomaly" : "Temperature"} at the pinned points by month, °C`}
            csvName={`sst-${view}-at-pins`}
          />
        </div>
      ),
    // the panel's own list: what any part of it shows
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      regionSeries,
      stripSeries,
      grid,
      anomalyScale,
      startYear,
      shownMonth,
      missing,
      manifest,
      view,
      times,
      pins,
      pinSeries,
      focusedPin,
      allLoaded,
      remove,
      goTo,
    ]
  )

  const panel = useMemo(
    () => (
      <section className="not-prose space-y-4" aria-label="Investigate">
        <div ref={setRegionsHome} />

        <div>
          <div className="mb-1 flex flex-wrap items-center gap-2 text-sm">
            <span className="font-medium" id="matrix-label">
              Every month, by year:
            </span>
            {pins.length > 0 ? (
              <ToggleGroup
                value={focusedPin ? String(focusedPin.pin.id) : "area"}
                aria-labelledby="matrix-label"
                onValueChange={(v) =>
                  setFocus(v === "area" ? "area" : Number(v))
                }
              >
                <ToggleGroupItem value="area">Whole map</ToggleGroupItem>
                {pins.map((p) => (
                  <ToggleGroupItem key={p.id} value={String(p.id)}>
                    Pin {p.slot + 1}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
            ) : (
              <span>{STRIP_REGION_NAME} average anomaly</span>
            )}
          </div>
          <Skeleton loading={!manifest && !missing}>
            <MonthMatrix
              startYear={startYear}
              values={
                focusedPin ? focusedPin.anomaly : (stripSeries?.anomaly ?? [])
              }
              colorFor={(v) => colorFor(anomalyScale, v)}
              formatValue={fmtAnomaly}
              selectedIndex={shownMonth}
              onSelect={goTo}
              label={`Monthly temperature anomaly, ${focusedPin ? `pin ${focusedPin.pin.slot + 1}` : `${STRIP_REGION_NAME} average`}`}
            />
          </Skeleton>
        </div>

        <PinList pins={pins} onRemove={remove} />
        <div ref={setChartHome} />
      </section>
    ),
    [
      stripSeries,
      anomalyScale,
      startYear,
      shownMonth,
      missing,
      manifest,
      pins,
      focusedPin,
      remove,
      goTo,
    ]
  )

  const landPanels = useMemo<LandPanel[]>(
    () => [
      {
        id: "regionSummary",
        content: regionSummary,
        home: regionsHome,
        size: { width: 246, height: 190 },
        narrow: 204,
      },
      ...(pinChart
        ? [
            {
              id: "pinChart",
              content: pinChart,
              home: chartHome,
              size: { width: 300, height: 290 },
              narrow: 246,
            },
          ]
        : []),
    ],
    [regionSummary, regionsHome, pinChart, chartHome]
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
              <strong>The temperature data isn&rsquo;t available.</strong> The
              files for this page could not be loaded. The map and the
              explanation below still work.
            </>
          ) : (
            <>
              {failed} of {years.length} years of monthly maps could not be
              loaded; those months show no temperature on the map.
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
              scale={mapScale}
              pins={mapPins}
              onMovePin={move}
              regionBox={null}
              onHover={(at) =>
                setHover(at && grid ? { ...at, cell: cellAt(at) } : null)
              }
              onClick={(at) => {
                const pin = add(at.lat, at.lng)
                if (pin) setFocus(pin.id)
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