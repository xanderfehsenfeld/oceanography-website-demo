"use client";

import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTheme } from "next-themes";



import { makeColorScale, sequential } from "@/lib/ocean/colormap";
import { LAND_FILL_CELLS } from "@/lib/ocean/field-texture";
import { cellIndex, cellsInBox, formatLatLng, nearestDataCell, type Cell, type OceanGrid } from "@/lib/ocean/grid";
import { hold } from "@/lib/ocean/held";
import type { Box, SurfaceManifest } from "@/lib/ocean/types";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import ColorLegend from "@/components/charts/color-legend";
import TimeSeriesChart, { type ChartSeries } from "@/components/charts/time-series-chart";
import TimelineStrip from "@/components/charts/timeline-strip";
import ClientFieldMap from "@/components/map/client-field-map";
import type { LandPanel } from "@/components/map/deck/land/land-overlay";



import ExplorerLayout, { EXPLORER_MAP_HEIGHT, type PageAbout } from "../_shared/ExplorerLayout";
import MapLegend from "../_shared/MapLegend";
import PinList from "../_shared/PinList";
import { PIN_COLOR_VARS, PIN_COLORS, usePins } from "../_shared/pins";
import { placeRegions } from "../_shared/regionPlaces";
import { useStartCamera } from "../_shared/useStartCamera";
import TimeDock from "../_shared/TimeDock";
import { useOcean } from "../_shared/useOcean";
import { useReducedMotion } from "../_shared/useReducedMotion";
import { useSurfacePlayback } from "./useSurfacePlayback";
import { SURFACE_VARIABLES, variableById, type SurfaceVariable } from "./variables";


const DAY_MS = 864e5
/** Opens on a summer day in the Blob years, with the Columbia plume and upwelling visible. */
const INITIAL_DATE = "2015-08-15"
/** The region whose average is the line in the time strip */
const STRIP_REGION = "pugetsound"
/** Where the map opens on a phone */
const NARROW_CAMERA = [47.4, -123.6, 7]

type Window = "all" | "year" | "season"

const isoDate = (t: number) => new Date(t).toISOString().slice(0, 10)
const longDate = (t: number) =>
  new Date(t).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  })

const formatValue = (v: SurfaceVariable, x: number) =>
  `${x.toFixed(v.digits)} ${v.units}${v.extra ? v.extra(x) : ""}`

/** 2nd-98th percentile of the values in view, for "fit colours to view". */
function percentileRange(
  values: Float32Array,
  grid: OceanGrid,
  view: Box
): [number, number] | null {
  const { r0, r1, c0, c1 } = cellsInBox(grid, view)
  const sample: number[] = []
  const stride = Math.max(
    1,
    Math.floor(Math.sqrt(((r1 - r0 + 1) * (c1 - c0 + 1)) / 40000))
  )
  for (let r = r0; r <= r1; r += stride) {
    for (let c = c0; c <= c1; c += stride) {
      const v = values[r * grid.cols + c]
      if (v === v) sample.push(v)
    }
  }
  if (sample.length < 10) return null
  sample.sort((a, b) => a - b)
  const lo = sample[Math.floor(sample.length * 0.02)]
  const hi = sample[Math.floor(sample.length * 0.98)]
  return hi > lo ? [lo, hi] : null
}

export default function SurfaceExplorer({
  children,
  about,
}: {
  children: ReactNode
  about: PageAbout
}) {
  const { resolvedTheme } = useTheme()
  const mapIsDark = resolvedTheme === "dark"

  const { data: grid } = useOcean<OceanGrid>(["ocean", "grid"])
  const { data: manifest } = useOcean<SurfaceManifest>([
    "ocean",
    "surface-manifest",
  ])

  const start = manifest
    ? Date.parse(manifest.start + "T00:00:00Z")
    : Date.UTC(2013, 0, 1)
  const dayCount = manifest?.dayCount ?? 4383

  const [variableId, setVariableId] = useState("temp")
  const variable = variableById(variableId)
  const [day, setDay] = useState(
    () => (Date.parse(INITIAL_DATE) - Date.UTC(2013, 0, 1)) / DAY_MS
  )
  const [playing, setPlaying] = useState(false)
  const [ranges, setRanges] = useState<Record<string, [number, number]>>({})
  const regionId = STRIP_REGION
  const [chartWindow, setChartWindow] = useState<Window>("year")
  // The visible area, for "fit colours to view". A ref: it changes on every
  // frame of a pan and nothing is drawn from it.
  const viewRef = useRef<Box | null>(null)
  const [hover, setHover] = useState<{
    lat: number
    lng: number
    cell: Cell | null
  } | null>(null)

  // Paused: the full-resolution day. Playing: two fields and how far the
  // map is between them; `day` follows the playhead.
  const { values, valuesNext, blend, shownDay, isLoading, error } =
    useSurfacePlayback({
      variable: variableId,
      day,
      dayCount,
      playing,
      stepDays: 1,
      setDay,
      setPlaying,
    })

  // The days play when the page opens
  const reducedMotion = useReducedMotion()
  const autoplayed = useRef(false)
  useEffect(() => {
    if (autoplayed.current || !manifest || !values || reducedMotion) return
    autoplayed.current = true
    setPlaying(true)
  }, [manifest, values, reducedMotion])

  const range = ranges[variableId] ?? variable.range
  const scale = useMemo(
    () => makeColorScale(sequential(variable.ramp), range, variable.transform),
    [variable, range]
  )

  const hasData = useCallback(
    (cell: Cell) =>
      !!grid &&
      !!values &&
      values[cellIndex(grid, cell)] === values[cellIndex(grid, cell)],
    [grid, values]
  )
  const { pins, add, move, remove } = usePins(grid, hasData)
  /** The water cell under (or right beside) a point on the map */
  const cellAt = (at: { lat: number; lng: number }) =>
    grid
      ? nearestDataCell(grid, at.lat, at.lng, hasData, LAND_FILL_CELLS)
      : null

  const cellsKey = pins.map((p) => `${p.row},${p.col}`).join(";")
  const { data: pinValues, isLoading: pinsLoading } = useOcean<Float32Array[]>(
    pins.length ? ["ocean", "point-series-many", variableId, cellsKey] : null
  )
  const { data: regionSeries } = useOcean<Record<string, Float32Array>>([
    "ocean",
    "region-series",
    variableId,
  ])

  const times = useMemo(
    () => Array.from({ length: dayCount }, (_, i) => start + i * DAY_MS),
    [dayCount, start]
  )

  const chartRange = useMemo((): [number, number] => {
    if (chartWindow === "all") return [0, dayCount - 1]
    if (chartWindow === "season") {
      return [Math.max(0, day - 45), Math.min(dayCount - 1, day + 45)]
    }
    const year = new Date(start + day * DAY_MS).getUTCFullYear()
    const y0 = (Date.UTC(year, 0, 1) - start) / DAY_MS
    const y1 = (Date.UTC(year + 1, 0, 1) - start) / DAY_MS - 1
    return [Math.max(0, y0), Math.min(dayCount - 1, y1)]
  }, [chartWindow, day, dayCount, start])

  const yearRange = useMemo((): [number, number] => {
    const year = new Date(start + day * DAY_MS).getUTCFullYear()
    const y0 = (Date.UTC(year, 0, 1) - start) / DAY_MS
    const y1 = (Date.UTC(year + 1, 0, 1) - start) / DAY_MS - 1
    return [Math.max(0, y0), Math.min(dayCount - 1, y1)]
  }, [day, dayCount, start])

  const region = grid?.regions.find((r) => r.id === regionId)
  const chartSeries: ChartSeries[] = [
    ...(regionSeries?.[regionId]
      ? [
          {
            id: "area",
            label: `${region?.label ?? "Area"} average`,
            color: "var(--area-line)",
            values: regionSeries[regionId],
            dashed: true,
          },
        ]
      : []),
    ...pins.flatMap((p, i) =>
      pinValues?.[i]
        ? [
            {
              id: `pin-${p.id}`,
              label: `Pin ${p.slot + 1}`,
              color: `var(--pin-${p.slot})`,
              values: pinValues[i],
            },
          ]
        : []
    ),
  ]

  const hoverValue =
    hover?.cell && grid && values ? values[cellIndex(grid, hover.cell)] : null

  const setDayClamped = (d: number) =>
    setDay(Math.min(dayCount - 1, Math.max(0, Math.round(d))))
  const step = (delta: number) => {
    setPlaying(false)
    setDayClamped(day + delta)
  }

  const hoverKnown = hoverValue !== null && hoverValue === hoverValue
  const year = new Date(start + day * DAY_MS).getUTCFullYear()

  const legend = (
    <MapLegend wide title={`Surface ${variable.label.toLowerCase()}`}>
      <ColorLegend
        scale={scale}
        units={variable.units}
        format={(v) => v.toFixed(range[1] - range[0] < 5 ? 1 : 0)}
        marker={hoverValue}
      />
      <ToggleGroup
        className="mt-1.5 w-full min-w-0 auto-cols-auto"
        aria-label="Variable"
        value={variableId}
        onValueChange={setVariableId}
      >
        {SURFACE_VARIABLES.map((v) => (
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
      <div className="mt-1 flex gap-2 text-[11px]">
        <button
          type="button"
          className="cursor-pointer underline underline-offset-2 disabled:opacity-50"
          disabled={!values || !grid}
          onClick={() => {
            const r =
              values &&
              grid &&
              viewRef.current &&
              percentileRange(values, grid, viewRef.current)
            if (r) setRanges((prev) => ({ ...prev, [variableId]: r }))
          }}
        >
          Fit colours to view
        </button>
        {ranges[variableId] && (
          <button
            type="button"
            className="cursor-pointer underline underline-offset-2"
            onClick={() =>
              setRanges((prev) => {
                const next = { ...prev }
                delete next[variableId]
                return next
              })
            }
          >
            Reset
          </button>
        )}
      </div>
    </MapLegend>
  )

  const controls = (
    <TimeDock
      label={
        // The date is also how to jump to another year
        <input
          type="date"
          aria-label="Date"
          data-testid="shown-date"
          className="h-7 w-full rounded border bg-transparent px-1 text-sm font-semibold"
          min={isoDate(start)}
          max={isoDate(start + (dayCount - 1) * DAY_MS)}
          value={isoDate(start + shownDay * DAY_MS)}
          onChange={(e) => {
            const t = Date.parse(e.target.value + "T00:00:00Z")
            if (Number.isFinite(t)) {
              setPlaying(false)
              setDayClamped((t - start) / DAY_MS)
            }
          }}
        />
      }
      status={error ? "Couldn't load this day" : isLoading ? "Loading…" : null}
      playing={playing}
      onTogglePlay={() => setPlaying((p) => !p)}
      onStep={(d) => step(d)}
      unit="day"
    >
      <TimelineStrip
        times={times}
        values={regionSeries?.[regionId]}
        range={yearRange}
        selectedIndex={day}
        onSelectIndex={(i) => {
          setPlaying(false)
          setDayClamped(i)
        }}
        seasons
        label={`Day of ${year}, with the ${region?.label ?? "area"} average`}
        formatValue={(v) => formatValue(variable, v)}
        formatTime={longDate}
      />
    </TimeDock>
  )

  // On the map's land when it has room for them, at these places in the
  // panel beside the map when it has not
  const [chartHome, setChartHome] = useState<HTMLElement | null>(null)
  const pinChart = pins.length > 0 && (
    <div className="space-y-2">
      <PinList pins={pins} onRemove={remove} />
      <div className="mb-1 flex flex-wrap items-center gap-2 text-sm in-data-[land-panel]:text-xs">
        <span className="font-medium">
          Daily {variable.label.toLowerCase()} ({variable.units})
          {pinsLoading && " · loading pins…"}
        </span>
        <ToggleGroup
          className="ml-auto"
          value={chartWindow}
          onValueChange={(v) => setChartWindow(v as Window)}
          aria-label="Chart time span"
        >
          <ToggleGroupItem value="season">3 months</ToggleGroupItem>
          <ToggleGroupItem value="year">Year</ToggleGroupItem>
          <ToggleGroupItem value="all">2013–2024</ToggleGroupItem>
        </ToggleGroup>
      </div>
      <Skeleton loading={!manifest}>
        <TimeSeriesChart
          times={times}
          series={chartSeries}
          range={chartRange}
          selectedIndex={day}
          onSelectIndex={(i) => {
            setPlaying(false)
            setDayClamped(i)
          }}
          formatValue={(x) => x.toFixed(Math.min(variable.digits, 1))}
          formatTime={longDate}
          height={220}
          label={`Daily ${variable.label.toLowerCase()} in ${variable.units}`}
          csvName={`surface-${variableId}-daily`}
        />
      </Skeleton>
      <p className="mt-1 text-xs text-[#666666] in-data-[land-panel]:hidden dark:text-[#9c9c9c]">
        Dashed: the {region?.label ?? "area"} average, also the line in the
        strip on the map. Pin values are averages over the block of 8 × 8 model
        cells around the pin (about 4 km across in Puget Sound, larger
        offshore); the map shows every cell.
      </p>
    </div>
  )

  const panel = (
    <section className="not-prose space-y-3" aria-label="Investigate">
      <h3 className="text-lg font-semibold">Compare places</h3>
      {pins.length === 0 && <PinList pins={[]} onRemove={remove} />}
      <div ref={setChartHome} />
    </section>
  )

  // (This page does not keep its camera in the link)
  const camera = useStartCamera(true, null, NARROW_CAMERA)!

  const regionValue = (id: string) => {
    const value = regionSeries?.[id]?.[shownDay]
    return value === undefined || value !== value
      ? null
      : { value: `${value.toFixed(variable.digits)} ${variable.units}` }
  }

  const landPanels: LandPanel[] = [
    ...(pinChart
      ? [
          {
            id: "pinChart",
            title: "Pins",
            priority: 2,
            content: pinChart,
            home: chartHome,
            size: { width: 300, height: 360 },
            narrow: 246,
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
        <ClientFieldMap
          initialLat={camera.initial[0]}
          initialLong={camera.initial[1]}
          zoom={camera.initial[2]}
          heightClassName={EXPLORER_MAP_HEIGHT}
          grid={grid}
          values={hold(values)}
          valuesNext={hold(valuesNext)}
          blend={blend}
          scale={scale}
          pins={pins.map((p) => ({
            id: p.id,
            lat: p.lat,
            lng: p.lng,
            label: String(p.slot + 1),
            color: PIN_COLORS[mapIsDark ? "dark" : "light"][p.slot],
          }))}
          onMovePin={move}
          regionBox={null}
          onHover={(at) =>
            setHover(at && grid ? { ...at, cell: cellAt(at) } : null)
          }
          onClick={(at) => {
            add(at.lat, at.lng)
            if (grid) setHover({ ...at, cell: cellAt(at) })
          }}
          onViewChange={(view) => {
            viewRef.current = view
          }}
          regions={placeRegions(grid?.regions, regionValue)}
          legend={legend}
          landPanels={landPanels}
          readout={
            hover && hoverKnown
              ? {
                  lat: hover.lat,
                  lng: hover.lng,
                  content: (
                    <>
                      <strong>{formatValue(variable, hoverValue)}</strong>
                      <br />
                      {longDate(start + shownDay * DAY_MS)}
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
        />
      }
    >
      {children}
    </ExplorerLayout>
  )
}