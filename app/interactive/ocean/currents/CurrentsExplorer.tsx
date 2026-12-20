"use client"

import {
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import { SegmentedControl, Skeleton } from "@radix-ui/themes"
import { useTheme } from "next-themes"
import { FaChevronLeft, FaChevronRight, FaPause, FaPlay } from "react-icons/fa"

import { lineRamp, makeColorScale, sequential } from "@/lib/ocean/colormap"
import {
  bearingOf,
  compassPoint,
  frameAt,
  interleave,
  KNOTS_PER_MS,
  speedField,
  velocityTable,
  type CurrentsFrame,
} from "@/lib/ocean/currents"
import { NO_DATA } from "@/lib/ocean/encoding"
import {
  cellIndex,
  formatLatLng,
  nearestDataCell,
  type Cell,
  type OceanGrid,
} from "@/lib/ocean/grid"
import type { CurrentsManifest } from "@/lib/ocean/types"
import { mapCamera, oneOf, text, useUrlState } from "@/lib/url-state"
import ColorLegend from "@/components/charts/color-legend"
import TimelineStrip from "@/components/charts/timeline-strip"
import ClientCurrentsMap from "@/components/map/client-currents-map"
import { ClientMapViewLoadingSkeleton } from "@/components/map/client-map-view"
import type { ParticleStats } from "@/components/map/deck/particle-layer"

import MapLegend from "../_shared/MapLegend"
import PanelButton from "../_shared/PanelButton"
import { useMonthClock } from "../_shared/useMonthClock"
import { monthLabel, useOcean } from "../_shared/useOcean"
import { monthIndex, monthKey } from "../hypoxia/months"
import { useCurrentsYears } from "./useCurrentsYears"
import { useReducedMotion } from "./useReducedMotion"

const MODES = ["month", "typical"] as const
type Mode = (typeof MODES)[number]
const MOTIONS = ["auto", "on", "off"] as const

const URL_STATE = {
  month: text("t", /^\d{4}-\d{2}$/),
  /** one month of one year, or the average of that month over all years */
  mode: oneOf("mode", MODES, "month"),
  /** speed as a coloured field under the particles */
  backdrop: oneOf("bg", ["off", "speed"] as const, "off"),
  /** particles or fixed arrows; "auto" follows the system's reduce-motion setting */
  motion: oneOf("motion", MOTIONS, "auto"),
  /** lat, lng, zoom */
  camera: mapCamera("c"),
}

// A summer month: the southward shelf current, the Columbia plume carried
// south-west and the outflow from the Strait of Juan de Fuca are all there
const DEFAULT_MONTH = "2021-07"
const DEFAULT_CAMERA = [47.4, -124.6, 7.4]
/** m/s; 99% of monthly-mean surface speeds are below 0.52 */
const SPEED_RANGE: [number, number] = [0, 0.5]
/** Playback: how long each month takes. Frames in between are blends. */
const MONTH_MS = 900
/** Months kept ready for the GPU (1.2 MB each as bytes, 2.5 MB as speeds) */
const FRAME_CACHE = 8

const LONG_MONTHS = Array.from({ length: 12 }, (_, m) =>
  new Date(Date.UTC(2001, m, 1)).toLocaleDateString("en-US", {
    month: "long",
    timeZone: "UTC",
  })
)

const fmtSpeed = (ms: number) =>
  `${(ms * 100).toFixed(ms < 0.1 ? 1 : 0)} cm/s (${(ms * KNOTS_PER_MS).toFixed(2)} knots)`

/** Whether to fetch every year ahead of time: not on data-saver or little memory. */
function canPreloadAll() {
  if (typeof navigator === "undefined") return false
  const nav = navigator as Navigator & {
    connection?: { saveData?: boolean }
    deviceMemory?: number
  }
  return !nav.connection?.saveData && (nav.deviceMemory ?? 8) >= 4
}

function cached<K, V>(cache: Map<K, V>, key: K, make: () => V): V {
  let value = cache.get(key)
  if (value === undefined) {
    value = make()
    if (cache.size >= FRAME_CACHE) cache.delete(cache.keys().next().value!)
    cache.set(key, value)
  }
  return value
}

export default function CurrentsExplorer({ children }: { children: ReactNode }) {
  const { resolvedTheme } = useTheme()
  const isDark = resolvedTheme === "dark"
  const systemReducedMotion = useReducedMotion()

  const { values: url, set, record, ready } = useUrlState(URL_STATE)

  const { data: grid, error: gridError } = useOcean<OceanGrid>([
    "ocean",
    "grid",
  ])
  const { data: manifest, error: manifestError } = useOcean<CurrentsManifest>([
    "ocean",
    "currents-manifest",
  ])
  const { data: climatology } = useOcean<Uint8Array>(
    manifest?.climatology ? ["ocean", "currents-climatology"] : null
  )

  const monthCount = manifest?.monthCount ?? 132
  const startYear = manifest?.start.year ?? 2014
  const cells = grid ? grid.rows * grid.cols : 0
  const typical = url.mode === "typical" && !!manifest?.climatology

  // The page's one time is a month of the record. In "typical" mode only
  // its calendar month matters, and the slider covers January to December.
  const month =
    monthIndex(url.month, startYear, monthCount) ??
    monthIndex(DEFAULT_MONTH, startYear, monthCount) ??
    0
  const year = Math.floor(month / 12)
  const setMonth = useCallback(
    (index: number) => set({ month: monthKey(startYear, index) }),
    [set, startYear]
  )
  const setCalendarMonth = useCallback(
    (m: number) => setMonth(Math.min(monthCount - 1, year * 12 + m)),
    [setMonth, monthCount, year]
  )
  const clock = useMonthClock({
    month: typical ? month % 12 : month,
    monthCount: typical ? 12 : monthCount,
    monthMs: MONTH_MS,
    onChange: typical ? setCalendarMonth : setMonth,
  })
  const { playing, shownMonth, baseMonth, goTo } = clock

  // ------------------------------------------------------------- frames

  const [preloadAll] = useState(canPreloadAll)
  // While playing, look ahead from the year being played
  const focusYear = typical ? year : Math.floor(baseMonth / 12)
  const { years, failed } = useCurrentsYears(
    manifest?.files.length ?? 0,
    focusYear,
    preloadAll
  )

  const table = useMemo(
    () => manifest && velocityTable(manifest.encoding),
    [manifest]
  )

  /** `index` is a month of the record, or a calendar month in typical mode */
  const frameFor = useCallback(
    (index: number): CurrentsFrame | null => {
      if (!cells) return null
      if (typical) return climatology ? frameAt(climatology, index, cells) : null
      const file = years[Math.floor(index / 12)]
      return file ? frameAt(file, index % 12, cells) : null
    },
    [typical, climatology, years, cells]
  )

  // The same array is handed to the map each time a month is shown, so the
  // layers know it is already on the GPU
  const packedCache = useRef(new Map<string, Uint8Array>())
  const speedCache = useRef(new Map<string, Float32Array>())
  useEffect(() => {
    packedCache.current.clear()
    speedCache.current.clear()
  }, [manifest, cells])
  const key = (index: number) => `${typical ? "typical" : "month"}:${index}`
  const packedFor = (index: number) => {
    const frame = frameFor(index)
    return (
      frame &&
      cached(packedCache.current, key(index), () => interleave(frame))
    )
  }
  const speedFor = (index: number) => {
    const frame = frameFor(index)
    return frame && table
      ? cached(speedCache.current, key(index), () => speedField(frame, table))
      : null
  }

  const last = (typical ? 12 : monthCount) - 1
  const frame = packedFor(baseMonth)
  const frameNext = playing && baseMonth < last ? packedFor(baseMonth + 1) : null
  const blend = frameNext ? clock.blend : 0
  const shownFrame = frameFor(shownMonth)

  const showBackdrop = url.backdrop === "speed"
  const reduceMotion =
    url.motion === "off" || (url.motion === "auto" && systemReducedMotion)

  // Over the bare map the lines are coloured by speed. Over the coloured
  // field the field carries the speed, and the lines are plain and fainter.
  const lineScale = useMemo(
    () =>
      makeColorScale(
        showBackdrop
          ? isDark
            ? () => "#f2f2f2"
            : () => "#10202c"
          : lineRamp(isDark),
        SPEED_RANGE
      ),
    [showBackdrop, isDark]
  )
  const fieldScale = useMemo(
    () => makeColorScale(sequential("tealblues"), SPEED_RANGE),
    []
  )
  const backdrop = useMemo(
    () =>
      showBackdrop
        ? {
            values: speedFor(baseMonth),
            valuesNext: frameNext ? speedFor(baseMonth + 1) : null,
            scale: fieldScale,
          }
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- speedFor changes with frameFor
    [showBackdrop, baseMonth, !!frameNext, frameFor, table, fieldScale]
  )
  const arrows = useMemo(
    () =>
      reduceMotion && shownFrame && table ? { frame: shownFrame, table } : null,
    [reduceMotion, shownFrame, table]
  )

  // -------------------------------------------------------------- hover

  const hasData = useCallback(
    (cell: Cell) =>
      !!grid &&
      !!shownFrame &&
      shownFrame.east[cellIndex(grid, cell)] !== NO_DATA,
    [grid, shownFrame]
  )
  const [hover, setHover] = useState<{ lat: number; lng: number } | null>(null)
  const hoverCell =
    hover && grid ? nearestDataCell(grid, hover.lat, hover.lng, hasData, 1) : null
  const hoverFlow = useMemo(() => {
    if (!hoverCell || !grid || !shownFrame || !table) return null
    const i = cellIndex(grid, hoverCell)
    const east = table[shownFrame.east[i]]
    const north = table[shownFrame.north[i]]
    return { speed: Math.hypot(east, north), bearing: bearingOf(east, north) }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the cell's indexes say whether it changed
  }, [hoverCell?.row, hoverCell?.col, grid, shownFrame, table])

  // --------------------------------------------------------------- text

  const times = useMemo(
    () =>
      Array.from({ length: typical ? 12 : monthCount }, (_, i) =>
        Date.UTC(typical ? 2001 : startYear, i, 15)
      ),
    [typical, monthCount, startYear]
  )
  const meanSpeed = useMemo(() => {
    const series = typical
      ? manifest?.climatology?.meanSpeed
      : manifest?.meanSpeed
    return series?.map((v) => v * 100)
  }, [typical, manifest])

  const timeLabel = typical
    ? `a typical ${LONG_MONTHS[shownMonth]}`
    : monthLabel(startYear, shownMonth)
  const loadedYears = years.filter(Boolean).length
  const missing = manifestError || gridError
  const isLoading = !grid || !frame
  const waitingForYear =
    !typical && !missing && !!manifest && !frameFor(shownMonth)

  // Particle counts and frame times go straight to the page's markup: they
  // change every second and nothing in React depends on them
  const statsRef = useRef<HTMLSpanElement>(null)
  const onParticleStats = useCallback((s: ParticleStats) => {
    const el = statsRef.current
    if (!el) return
    el.dataset.count = String(s.count)
    el.dataset.target = String(s.target)
    el.dataset.frameMs = s.frameMs.toFixed(2)
    el.dataset.cpuMs = s.cpuMs.toFixed(3)
    el.textContent = `${s.count.toLocaleString("en-US")} particles`
  }, [])

  // Built with useMemo so that playback, which re-renders this component on
  // every frame to move the blend, doesn't re-render them until something
  // they show changes.

  const legend = useMemo(
    () => (
      <MapLegend title="Surface current speed">
        <ColorLegend
          scale={showBackdrop ? fieldScale : lineScale}
          units="cm/s"
          format={(v) => (v * 100).toFixed(0)}
          marker={hoverFlow?.speed}
        />
        <div className="mt-1 text-[11px] opacity-80" data-testid="legend-note">
          {reduceMotion
            ? "Arrows point the way the water moves; longer is faster."
            : "Lines move with the water; faster water moves faster."}{" "}
          Monthly mean, tides averaged out.
        </div>
      </MapLegend>
    ),
    [showBackdrop, fieldScale, lineScale, hoverFlow?.speed, reduceMotion]
  )

  const controls = useMemo(
    () => (
      <div className={isDark ? "" : "dark"}>
        <div
          className="flex flex-col gap-2 border bg-background p-3 text-foreground"
          onPointerMove={(e) => e.stopPropagation()}
        >
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <SegmentedControl.Root
              size="1"
              value={typical ? "typical" : "month"}
              aria-label="Which months"
              onValueChange={(v) => {
                // Settle on the month being shown; the year in the link
                // is kept, so switching back returns to the same month
                if (playing) clock.toggle()
                set({ mode: v as Mode })
              }}
            >
              <SegmentedControl.Item value="month">
                This month
              </SegmentedControl.Item>
              <SegmentedControl.Item value="typical">
                Typical month
              </SegmentedControl.Item>
            </SegmentedControl.Root>
            <label className="flex cursor-pointer items-center gap-1.5 text-xs">
              <input
                type="checkbox"
                checked={showBackdrop}
                onChange={(e) =>
                  set({ backdrop: e.target.checked ? "speed" : "off" })
                }
              />
              Colour the water by speed
            </label>
            <label className="flex cursor-pointer items-center gap-1.5 text-xs">
              <input
                type="checkbox"
                checked={!reduceMotion}
                onChange={(e) => set({ motion: e.target.checked ? "on" : "off" })}
              />
              Animate
            </label>
            <div className="ml-auto flex items-center gap-1">
              <PanelButton
                aria-label="Previous month"
                onClick={() => goTo(shownMonth - 1)}
              >
                <FaChevronLeft />
              </PanelButton>
              <PanelButton
                aria-label={playing ? "Pause" : "Play through the months"}
                onClick={clock.toggle}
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
                {typical
                  ? `${LONG_MONTHS[shownMonth]}, average of ${manifest?.climatology?.years ?? 11} years`
                  : monthLabel(startYear, shownMonth)}
              </strong>
            </Skeleton>
            <span className="text-xs opacity-80" data-testid="load-status">
              {missing
                ? "No current data"
                : waitingForYear
                  ? `Loading ${startYear + Math.floor(shownMonth / 12)}…`
                  : "Monthly mean current at the sea surface"}
              {!reduceMotion && !missing && (
                <>
                  {" · "}
                  <span ref={statsRef} data-testid="particle-stats" />
                </>
              )}
            </span>
          </div>
          <TimelineStrip
            times={times}
            values={meanSpeed}
            selectedIndex={shownMonth}
            onSelectIndex={goTo}
            seasons={typical}
            label="Month, with the mean surface speed over the whole map"
            formatValue={(v) => `${v.toFixed(1)} cm/s`}
            formatTime={(t) => {
              const d = new Date(t)
              return typical
                ? LONG_MONTHS[d.getUTCMonth()]
                : monthLabel(d.getUTCFullYear(), d.getUTCMonth())
            }}
          />
          <p className="min-h-[2.5em] text-xs tabular-nums" data-testid="readout">
            {hover && hoverFlow ? (
              <>
                {formatLatLng(hover.lat, hover.lng)}:{" "}
                <strong>{fmtSpeed(hoverFlow.speed)}</strong>
                {hoverFlow.speed > 0 && (
                  <>
                    {" "}
                    towards{" "}
                    <strong>{compassPoint(hoverFlow.bearing)}</strong> (
                    {Math.round(hoverFlow.bearing)}°)
                  </>
                )}
                , mean for {timeLabel}
              </>
            ) : hover ? (
              <>{formatLatLng(hover.lat, hover.lng)}: no ocean data here</>
            ) : (
              <>
                Hover over the water to read the speed and direction. Line:
                mean surface speed over the whole map.
              </>
            )}
          </p>
        </div>
      </div>
    ),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- clock.toggle and the other handlers change only with what is listed
    [
      isDark,
      typical,
      showBackdrop,
      reduceMotion,
      shownMonth,
      playing,
      isLoading,
      missing,
      waitingForYear,
      times,
      meanSpeed,
      hover,
      hoverFlow,
      timeLabel,
      startYear,
      manifest,
      goTo,
      set,
    ]
  )

  const [sparse] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(pointer: coarse)").matches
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
              <strong>The surface-current data isn&rsquo;t available.</strong>{" "}
              {manifestError
                ? "The files for this page (currents/manifest.json and the monthly currents) could not be loaded; they may not have been published yet."
                : "The model grid (grid.json) could not be loaded."}{" "}
              The map and the explanation below still work.
            </>
          ) : (
            <>
              {failed} of {manifest?.files.length} years of monthly currents
              could not be loaded; those months show the last month that did
              load.
            </>
          )}
        </p>
      )}
      <div className="gap-4 lg:flex">
        {/* The camera in the link is only read when the map is created */}
        {ready ? (
          <ClientCurrentsMap
            initialLat={camera[0]}
            initialLong={camera[1]}
            zoom={camera[2]}
            grid={grid}
            frame={frame}
            frameNext={frameNext}
            blend={blend}
            maxComponent={manifest?.encoding.max ?? 1}
            scale={lineScale}
            backdrop={backdrop}
            arrows={arrows}
            sparse={sparse}
            onHover={setHover}
            onCameraChange={({ lat, lng, zoom }) => {
              const moved = [lat, lng, zoom].some(
                (v, i) => Math.abs(v - DEFAULT_CAMERA[i]) > 1e-3
              )
              record({ camera: moved ? [lat, lng, zoom] : null })
            }}
            onParticleStats={onParticleStats}
            legend={legend}
            controls={controls}
          />
        ) : (
          <ClientMapViewLoadingSkeleton />
        )}

        <div className="flex-1 gap-2">
          <p
            className="not-prose mb-4 text-sm text-[#666666] dark:text-[#9c9c9c]"
            data-testid="load-progress"
          >
            {missing
              ? null
              : loadedYears < (manifest?.files.length ?? 0) && preloadAll
                ? `Loading the other years in the background: ${loadedYears} of ${manifest?.files.length} ready.`
                : null}
          </p>
          {children}
        </div>
      </div>
    </>
  )
}
