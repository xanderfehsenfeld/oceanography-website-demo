"use client"

import {
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { SegmentedControl, Select, Skeleton, Slider } from "@radix-ui/themes"
import { useTheme } from "next-themes"
import { FaChevronLeft, FaChevronRight, FaPause, FaPlay } from "react-icons/fa"

import { makeColorScale, sequential } from "@/lib/ocean/colormap"
import { LAND_FILL_CELLS } from "@/lib/ocean/field-texture"
import {
  cellIndex,
  cellsInBox,
  formatLatLng,
  nearestDataCell,
  type Cell,
  type OceanGrid,
} from "@/lib/ocean/grid"
import type { Box, SurfaceManifest } from "@/lib/ocean/types"
import ColorLegend from "@/components/charts/color-legend"
import TimeSeriesChart, {
  type ChartSeries,
} from "@/components/charts/time-series-chart"
import TimelineStrip from "@/components/charts/timeline-strip"
import ClientFieldMap from "@/components/map/client-field-map"

import MapLegend from "../_shared/MapLegend"
import PanelButton from "../_shared/PanelButton"
import PinList from "../_shared/PinList"
import { PIN_COLOR_VARS, PIN_COLORS, usePins } from "../_shared/pins"
import { useOcean } from "../_shared/useOcean"
import { prefetchSurfaceDay, useSurfaceDay } from "./useSurfaceDay"
import {
  SURFACE_VARIABLES,
  variableById,
  type SurfaceVariable,
} from "./variables"

const DAY_MS = 864e5
/** Opens on a summer day in the Blob years, with the Columbia plume and upwelling visible. */
const INITIAL_DATE = "2015-08-15"
/** Shortest time a day stays on screen during playback (~12 days a second) */
const PLAY_DELAY_MS = 80
const PREFETCH_DAYS = 8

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

export default function SurfaceExplorer({ children }: { children: ReactNode }) {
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
  const [stepDays, setStepDays] = useState(1)
  const [ranges, setRanges] = useState<Record<string, [number, number]>>({})
  const [regionId, setRegionId] = useState("pugetsound")
  const [chartWindow, setChartWindow] = useState<Window>("year")
  // The visible area, for "fit colours to view". A ref: it changes on every
  // frame of a pan and nothing is drawn from it.
  const viewRef = useRef<Box | null>(null)
  const [hover, setHover] = useState<{
    lat: number
    lng: number
    cell: Cell | null
  } | null>(null)

  const { values, loadedKey, isLoading, error } = useSurfaceDay(variableId, day)
  const shownDay = loadedKey ? Number(loadedKey.split("/")[1]) : day

  const range = ranges[variableId] ?? variable.range
  const scale = useMemo(
    () => makeColorScale(sequential(variable.ramp), range, variable.transform),
    [variable, range]
  )

  // Fetch around the day on screen once it has loaded: further ahead during
  // playback, one step either way otherwise, so stepping feels instant.
  useEffect(() => {
    if (isLoading) return
    const ahead = playing ? PREFETCH_DAYS : 1
    for (let i = playing ? 1 : -1; i <= ahead; i++) {
      const d = day + i * stepDays
      if (i !== 0 && d >= 0 && d < dayCount) prefetchSurfaceDay(variableId, d)
    }
  }, [playing, isLoading, day, stepDays, dayCount, variableId])

  // Playback: move on once the day on screen has loaded.
  useEffect(() => {
    if (!playing || isLoading) return
    const id = setTimeout(() => {
      if (day + stepDays >= dayCount) setPlaying(false)
      else setDay(day + stepDays)
    }, PLAY_DELAY_MS)
    return () => clearTimeout(id)
  }, [playing, isLoading, day, stepDays, dayCount])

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

  return (
    <div className={`gap-4 lg:flex ${PIN_COLOR_VARS}`}>
      <ClientFieldMap
        initialLat={47.4}
        initialLong={-123.6}
        zoom={7}
        grid={grid}
        values={values}
        scale={scale}
        pins={pins.map((p) => ({
          id: p.id,
          lat: p.lat,
          lng: p.lng,
          label: String(p.slot + 1),
          color: PIN_COLORS[mapIsDark ? "dark" : "light"][p.slot],
        }))}
        onMovePin={move}
        regionBox={region?.box ?? null}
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
        legend={
          <MapLegend title={`Surface ${variable.label.toLowerCase()}`}>
            <ColorLegend
              scale={scale}
              units={variable.units}
              format={(v) => v.toFixed(range[1] - range[0] < 5 ? 1 : 0)}
              marker={hoverValue}
            />
          </MapLegend>
        }
        controls={
          <div className={mapIsDark ? "" : "dark"}>
            <div
              className="flex flex-col gap-2 border bg-background p-3 text-foreground"
              onPointerMove={(e) => e.stopPropagation()}
            >
              {/* Wraps on narrow screens, unlike Radix's SegmentedControl */}
              <div
                role="group"
                aria-label="Variable"
                className="flex flex-wrap gap-1"
              >
                {SURFACE_VARIABLES.map((v) => (
                  <PanelButton
                    key={v.id}
                    aria-pressed={v.id === variableId}
                    title={v.label}
                    onClick={() => setVariableId(v.id)}
                    className={
                      v.id === variableId
                        ? "bg-white! font-semibold text-black! hover:bg-white!"
                        : ""
                    }
                  >
                    {v.short}
                  </PanelButton>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  aria-label="Date"
                  className="h-7 rounded border border-white/20 bg-transparent px-1 text-sm [color-scheme:dark]"
                  min={isoDate(start)}
                  max={isoDate(start + (dayCount - 1) * DAY_MS)}
                  value={isoDate(start + day * DAY_MS)}
                  onChange={(e) => {
                    const t = Date.parse(e.target.value + "T00:00:00Z")
                    if (Number.isFinite(t)) {
                      setPlaying(false)
                      setDayClamped((t - start) / DAY_MS)
                    }
                  }}
                />
                <span className="text-xs opacity-80" aria-live="off">
                  {isLoading
                    ? "Loading…"
                    : error
                      ? "Couldn't load this day"
                      : ""}
                </span>
                <div className="ml-auto flex items-center gap-1">
                  <PanelButton
                    aria-label={`Back ${stepDays === 1 ? "a day" : "a week"}`}
                    onClick={() => step(-stepDays)}
                  >
                    <FaChevronLeft />
                  </PanelButton>
                  <PanelButton
                    aria-label={playing ? "Pause" : "Play forward in time"}
                    onClick={() => setPlaying((p) => !p)}
                  >
                    {playing ? <FaPause /> : <FaPlay />}
                  </PanelButton>
                  <PanelButton
                    aria-label={`Forward ${stepDays === 1 ? "a day" : "a week"}`}
                    onClick={() => step(stepDays)}
                  >
                    <FaChevronRight />
                  </PanelButton>
                  <div
                    role="group"
                    aria-label="Step size"
                    className="ml-1 flex overflow-hidden rounded"
                  >
                    {[
                      { days: 1, label: "Day" },
                      { days: 7, label: "Week" },
                    ].map((option) => (
                      <PanelButton
                        key={option.days}
                        aria-pressed={stepDays === option.days}
                        onClick={() => setStepDays(option.days)}
                        className={`rounded-none ${
                          stepDays === option.days
                            ? "bg-white! font-semibold text-black! hover:bg-white!"
                            : ""
                        }`}
                      >
                        {option.label}
                      </PanelButton>
                    ))}
                  </div>
                </div>
              </div>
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
                label={`Day of ${new Date(start + day * DAY_MS).getUTCFullYear()}, with the ${region?.label ?? "area"} average`}
                formatValue={(v) => formatValue(variable, v)}
                formatTime={longDate}
              />
              <div className="flex items-center gap-2 text-[11px] opacity-80">
                <span className="tabular-nums">
                  {isoDate(start).slice(0, 4)}
                </span>
                <Slider
                  size="1"
                  className="flex-1"
                  min={0}
                  max={dayCount - 1}
                  step={1}
                  value={[day]}
                  aria-label="Day, across all years"
                  onValueChange={([v]) => {
                    setPlaying(false)
                    setDay(v)
                  }}
                />
                <span className="tabular-nums">
                  {isoDate(start + (dayCount - 1) * DAY_MS).slice(0, 4)}
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <span className="mr-auto text-xs opacity-80">
                  Line: {region?.label ?? "area"} average, this year
                </span>
                <PanelButton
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
                </PanelButton>
                {ranges[variableId] && (
                  <PanelButton
                    className="bg-transparent underline"
                    onClick={() =>
                      setRanges((prev) => {
                        const next = { ...prev }
                        delete next[variableId]
                        return next
                      })
                    }
                  >
                    Reset colours
                  </PanelButton>
                )}
              </div>
              <p
                className="min-h-[2.5em] text-xs tabular-nums"
                data-testid="readout"
              >
                <strong data-testid="shown-date">
                  {longDate(start + shownDay * DAY_MS)}
                </strong>
                {" · "}
                {hover && hoverValue !== null && hoverValue === hoverValue ? (
                  <>
                    {formatLatLng(hover.lat, hover.lng)}:{" "}
                    <strong>{formatValue(variable, hoverValue)}</strong>
                  </>
                ) : hover ? (
                  <>{formatLatLng(hover.lat, hover.lng)}: no ocean data here</>
                ) : (
                  <>Hover over the water to read values.</>
                )}
              </p>
            </div>
          </div>
        }
      />

      <div className="flex-1 gap-2">
        <section className="not-prose mb-6 space-y-3" aria-label="Investigate">
          <h3 className="text-lg font-semibold">Investigate</h3>

          <label className="flex flex-wrap items-center gap-2 text-sm">
            Area average:
            <Select.Root value={regionId} onValueChange={setRegionId} size="1">
              <Select.Trigger aria-label="Area to average" />
              <Select.Content>
                {grid?.regions.map((r) => (
                  <Select.Item key={r.id} value={r.id}>
                    {r.label}
                  </Select.Item>
                ))}
              </Select.Content>
            </Select.Root>
          </label>

          <PinList pins={pins} onRemove={remove} />

          <div>
            <div className="mb-1 flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium">
                Daily {variable.label.toLowerCase()} ({variable.units})
                {pinsLoading && " · loading pins…"}
              </span>
              <SegmentedControl.Root
                size="1"
                className="ml-auto"
                value={chartWindow}
                onValueChange={(v) => setChartWindow(v as Window)}
                aria-label="Chart time span"
              >
                <SegmentedControl.Item value="season">
                  3 months
                </SegmentedControl.Item>
                <SegmentedControl.Item value="year">Year</SegmentedControl.Item>
                <SegmentedControl.Item value="all">
                  2013–2024
                </SegmentedControl.Item>
              </SegmentedControl.Root>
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
            <p className="mt-1 text-xs text-[#666666] dark:text-[#9c9c9c]">
              Pin values are averages over the block of 8 × 8 model cells around
              the pin (about 4 km across in Puget Sound, larger offshore); the
              map shows every cell.
            </p>
          </div>
        </section>
        {children}
      </div>
    </div>
  )
}
