"use client"

import { ReactNode, useCallback, useEffect, useMemo, useState } from "react"
import { SegmentedControl, Select, Skeleton } from "@radix-ui/themes"
import { useTheme } from "next-themes"
import { FaChevronLeft, FaChevronRight, FaPause, FaPlay } from "react-icons/fa"

import {
  colorFor,
  divergingBlueRed,
  makeColorScale,
  sequential,
} from "@/lib/ocean/colormap"
import { decodeTable } from "@/lib/ocean/encoding"
import { LAND_FILL_CELLS } from "@/lib/ocean/field-texture"
import {
  cellIndex,
  formatLatLng,
  nearestDataCell,
  type Cell,
  type OceanGrid,
} from "@/lib/ocean/grid"
import type { SstAnomalyManifest } from "@/lib/ocean/types"
import ColorLegend from "@/components/charts/color-legend"
import MonthMatrix from "@/components/charts/month-matrix"
import TimeSeriesChart, {
  type ChartSeries,
} from "@/components/charts/time-series-chart"
import TimelineStrip from "@/components/charts/timeline-strip"
import ClientFieldMap from "@/components/map/client-field-map"

import MapLegend from "../_shared/MapLegend"
import PanelButton from "../_shared/PanelButton"
import PinList from "../_shared/PinList"
import { PIN_COLOR_VARS, PIN_COLORS, usePins } from "../_shared/pins"
import { monthLabel, signed, useOcean } from "../_shared/useOcean"
import { useSstYears } from "./useSstYears"

type View = "anomaly" | "temperature"

const ANOMALY_RANGE: [number, number] = [-3, 3]
const TEMPERATURE_RANGE: [number, number] = [4, 20]
const PLAY_INTERVAL_MS = 800

const fmtAnomaly = (v: number) => `${signed(v)} °C`
const fmtTemp = (v: number) => `${v.toFixed(1)} °C`

export default function HeatwaveExplorer({
  children,
}: {
  children: ReactNode
}) {
  const { resolvedTheme } = useTheme()
  const isDark = resolvedTheme === "dark"

  const { data: grid } = useOcean<OceanGrid>(["ocean", "grid"])
  const { data: manifest } = useOcean<SstAnomalyManifest>([
    "ocean",
    "sst-manifest",
  ])
  const { data: climatology } = useOcean<Uint8Array>([
    "ocean",
    "sst-climatology",
  ])
  // Years arrive one by one; pin charts fill in as they do
  const years = useSstYears(manifest?.anomaly.files.length ?? 0)

  const [month, setMonth] = useState(13) // February 2015: the Blob at its peak
  const [view, setView] = useState<View>("anomaly")
  const [regionId, setRegionId] = useState("all")
  const [focus, setFocus] = useState<"area" | number>("area")
  const [playing, setPlaying] = useState(false)
  const [hover, setHover] = useState<{
    lat: number
    lng: number
    cell: Cell | null
  } | null>(null)

  const monthCount = manifest?.monthCount ?? 132
  const startYear = manifest?.start.year ?? 2014
  const cells = grid ? grid.rows * grid.cols : 0

  // The year file for the current month loads first so the map appears
  // quickly; the others follow for the time series.
  const yearIndex = Math.floor(month / 12)
  const { data: yearBytes } = useOcean<Uint8Array>([
    "ocean",
    "sst-year",
    yearIndex,
  ])

  const tables = useMemo(
    () =>
      manifest && {
        anomaly: decodeTable(manifest.anomaly.encoding),
        temperature: decodeTable(manifest.climatology.encoding),
      },
    [manifest]
  )

  /** anomaly / temperature / normal at one cell for one month */
  const valuesAt = useCallback(
    (m: number, i: number, frames?: Uint8Array) => {
      if (!tables || !climatology) return null
      const bytes = frames ?? years[Math.floor(m / 12)]
      if (!bytes) return null
      const anomaly = tables.anomaly[bytes[(m % 12) * cells + i]]
      const normal = tables.temperature[climatology[(m % 12) * cells + i]]
      return { anomaly, normal, temperature: anomaly + normal }
    },
    [tables, climatology, years, cells]
  )

  const field = useMemo(() => {
    if (!tables || !climatology || !yearBytes || !cells) return null
    const frame = yearBytes.subarray(
      (month % 12) * cells,
      ((month % 12) + 1) * cells
    )
    const out = new Float32Array(cells)
    if (view === "anomaly") {
      for (let i = 0; i < cells; i++) out[i] = tables.anomaly[frame[i]]
    } else {
      const normal = climatology.subarray(
        (month % 12) * cells,
        ((month % 12) + 1) * cells
      )
      for (let i = 0; i < cells; i++)
        out[i] = tables.anomaly[frame[i]] + tables.temperature[normal[i]]
    }
    return out
  }, [tables, climatology, yearBytes, cells, month, view])

  const mapScale = useMemo(
    () =>
      view === "anomaly"
        ? makeColorScale(divergingBlueRed(isDark), ANOMALY_RANGE)
        : makeColorScale(sequential("oranges", isDark), TEMPERATURE_RANGE),
    [view, isDark]
  )
  const matrixScale = useMemo(
    () => makeColorScale(divergingBlueRed(isDark), ANOMALY_RANGE),
    [isDark]
  )

  const hasData = useCallback(
    (cell: Cell) =>
      !!grid && !!climatology && climatology[cellIndex(grid, cell)] !== 255,
    [grid, climatology]
  )
  const { pins, add, move, remove } = usePins(grid, hasData)
  /** The water cell under (or right beside) a point on the map */
  const cellAt = (at: { lat: number; lng: number }) =>
    grid
      ? nearestDataCell(grid, at.lat, at.lng, hasData, LAND_FILL_CELLS)
      : null

  useEffect(() => {
    if (!playing) return
    const id = setInterval(() => {
      setMonth((m) => {
        if (m + 1 >= monthCount) {
          setPlaying(false)
          return m
        }
        return m + 1
      })
    }, PLAY_INTERVAL_MS)
    return () => clearInterval(id)
  }, [playing, monthCount])

  const times = useMemo(
    () =>
      Array.from({ length: monthCount }, (_, i) => Date.UTC(startYear, i, 15)),
    [monthCount, startYear]
  )

  const region = grid?.regions.find((r) => r.id === regionId)
  const regionSeries = manifest?.regionSeries[regionId]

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

  // Keep the matrix's focus valid when pins come and go
  const focusedPin = pinSeries.find((s) => s.pin.id === focus)
  const matrixValues = focusedPin
    ? focusedPin.anomaly
    : (regionSeries?.anomaly ?? [])

  const chartSeries: ChartSeries[] = [
    ...(regionSeries
      ? [
          {
            id: "area",
            label: `${region?.label ?? "Area"} average`,
            color: "var(--area-line)",
            values: regionSeries[view],
            dashed: true,
          },
        ]
      : []),
    ...pinSeries.map((s) => ({
      id: `pin-${s.pin.id}`,
      label: `Pin ${s.pin.slot + 1}`,
      color: `var(--pin-${s.pin.slot})`,
      values: s[view],
    })),
  ]

  const hoverValues =
    hover?.cell && grid
      ? valuesAt(month, cellIndex(grid, hover.cell), yearBytes)
      : null
  const isLoading = !grid || !field
  const yearsLoading = years.filter(Boolean).length < years.length

  const step = (delta: number) => {
    setPlaying(false)
    setMonth((m) => Math.min(monthCount - 1, Math.max(0, m + delta)))
  }

  return (
    <div className={`gap-4 lg:flex ${PIN_COLOR_VARS}`}>
      <ClientFieldMap
        initialLat={47.6}
        initialLong={-124.9}
        zoom={7}
        grid={grid}
        values={field}
        scale={mapScale}
        pins={pins.map((p) => ({
          id: p.id,
          lat: p.lat,
          lng: p.lng,
          label: String(p.slot + 1),
          color: PIN_COLORS[isDark ? "dark" : "light"][p.slot],
        }))}
        onMovePin={move}
        regionBox={region?.box ?? null}
        onHover={(at) =>
          setHover(at && grid ? { ...at, cell: cellAt(at) } : null)
        }
        onClick={(at) => {
          const pin = add(at.lat, at.lng)
          if (pin) setFocus(pin.id)
          if (grid) setHover({ ...at, cell: cellAt(at) })
        }}
        legend={
          <MapLegend
            title={
              view === "anomaly"
                ? "Sea surface temperature anomaly"
                : "Sea surface temperature"
            }
          >
            <ColorLegend
              scale={mapScale}
              units="°C"
              format={
                view === "anomaly" ? (v) => signed(v, 0) : (v) => v.toFixed(0)
              }
              marker={hoverValues ? hoverValues[view] : null}
            />
          </MapLegend>
        }
        controls={
          <div className={isDark ? "" : "dark"}>
            <div
              className="flex flex-col gap-2 border bg-background p-3 text-foreground"
              onPointerMove={(e) => e.stopPropagation()}
            >
              <div className="flex flex-wrap items-center gap-2">
                <SegmentedControl.Root
                  size="1"
                  value={view}
                  onValueChange={(v) => setView(v as View)}
                >
                  <SegmentedControl.Item value="anomaly">
                    Anomaly
                  </SegmentedControl.Item>
                  <SegmentedControl.Item value="temperature">
                    Temperature
                  </SegmentedControl.Item>
                </SegmentedControl.Root>
                <div className="ml-auto flex items-center gap-1">
                  <PanelButton
                    aria-label="Previous month"
                    onClick={() => step(-1)}
                  >
                    <FaChevronLeft />
                  </PanelButton>
                  <PanelButton
                    aria-label={playing ? "Pause" : "Play through the months"}
                    onClick={() => {
                      if (month >= monthCount - 1) setMonth(0)
                      setPlaying((p) => !p)
                    }}
                  >
                    {playing ? <FaPause /> : <FaPlay />}
                  </PanelButton>
                  <PanelButton aria-label="Next month" onClick={() => step(1)}>
                    <FaChevronRight />
                  </PanelButton>
                </div>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <Skeleton loading={isLoading}>
                  <strong className="text-sm" data-testid="month-label">
                    {monthLabel(startYear, month)}
                  </strong>
                </Skeleton>
                <span className="text-xs opacity-80">
                  {view === "anomaly"
                    ? "Difference from the 2014–2024 average for this month"
                    : "Monthly mean surface temperature"}
                </span>
              </div>
              <TimelineStrip
                times={times}
                values={regionSeries?.anomaly}
                selectedIndex={month}
                onSelectIndex={(i) => {
                  setPlaying(false)
                  setMonth(i)
                }}
                baseline={0}
                label={`Month, with the ${region?.label ?? "area"} average anomaly`}
                formatValue={fmtAnomaly}
                formatTime={(t) => {
                  const d = new Date(t)
                  return monthLabel(d.getUTCFullYear(), d.getUTCMonth())
                }}
              />
              <p className="text-xs opacity-80">
                Shading: {region?.label ?? "area"} average,{" "}
                <span className="text-[#f7b0ad]">warmer</span> or{" "}
                <span className="text-[#9dc8f7]">cooler</span> than usual
              </p>
              <p
                className="min-h-[2.5em] text-xs tabular-nums"
                data-testid="readout"
              >
                {hover &&
                hoverValues &&
                hoverValues.anomaly === hoverValues.anomaly ? (
                  <>
                    {formatLatLng(hover.lat, hover.lng)}:{" "}
                    <strong>{fmtTemp(hoverValues.temperature)}</strong>, usually{" "}
                    {fmtTemp(hoverValues.normal)} in{" "}
                    {monthLabel(startYear, month).split(" ")[0]} (
                    <strong>{fmtAnomaly(hoverValues.anomaly)}</strong>)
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
              <span className="font-medium">Monthly anomaly, every month:</span>
              <SegmentedControl.Root
                size="1"
                value={focusedPin ? String(focusedPin.pin.id) : "area"}
                onValueChange={(v) =>
                  setFocus(v === "area" ? "area" : Number(v))
                }
              >
                <SegmentedControl.Item value="area">Area</SegmentedControl.Item>
                {pins.map((p) => (
                  <SegmentedControl.Item key={p.id} value={String(p.id)}>
                    Pin {p.slot + 1}
                  </SegmentedControl.Item>
                ))}
              </SegmentedControl.Root>
            </div>
            <Skeleton loading={!manifest}>
              <MonthMatrix
                startYear={startYear}
                values={matrixValues}
                colorFor={(v) => colorFor(matrixScale, v)}
                formatValue={fmtAnomaly}
                selectedIndex={month}
                onSelect={(i) => {
                  setPlaying(false)
                  setMonth(i)
                }}
                label={`Monthly temperature anomaly, ${focusedPin ? `pin ${focusedPin.pin.slot + 1}` : region?.label}`}
              />
            </Skeleton>
          </div>

          <div>
            <p className="mb-1 text-sm font-medium">
              {view === "anomaly"
                ? "Temperature anomaly over time"
                : "Surface temperature over time"}
              {pins.length > 0 && yearsLoading && " (loading pins…)"}
            </p>
            <TimeSeriesChart
              times={times}
              series={chartSeries}
              selectedIndex={month}
              onSelectIndex={(i) => {
                setPlaying(false)
                setMonth(i)
              }}
              formatValue={
                view === "anomaly" ? (v) => signed(v) : (v) => v.toFixed(1)
              }
              formatTime={(t) =>
                monthLabel(
                  startYear,
                  Math.round((t - times[0]) / (30.44 * 864e5))
                )
              }
              baseline={view === "anomaly" ? 0 : undefined}
              label={`${view === "anomaly" ? "Temperature anomaly" : "Temperature"} by month, °C`}
              csvName={`sst-${view}-monthly`}
            />
          </div>
        </section>
        {children}
      </div>
    </div>
  )
}
