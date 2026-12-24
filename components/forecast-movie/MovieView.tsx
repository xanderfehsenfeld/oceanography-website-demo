"use client"

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import type { Viewport } from "@deck.gl/core"
import { FaChevronLeft, FaChevronRight, FaPause, FaPlay } from "react-icons/fa"
import useSWR from "swr"

import {
  makeColorScale,
  sequential,
  type ColorScale,
} from "@/lib/ocean/colormap"
import { decodeTable, NO_DATA } from "@/lib/ocean/encoding"
import { fetchHypoxiaDepth, fetchHypoxiaManifest } from "@/lib/ocean/fetchers"
import {
  bracket,
  cellValue,
  decodeFrame,
  fetchForecastGrid,
  fetchForecastManifest,
  fetchLatestForecast,
  fetchMoorings,
  interpolateAt,
  loadFrame,
  peekFrame,
  type ForecastManifest,
} from "@/lib/ocean/forecast"
import {
  buildTimeline,
  daysBefore,
  earlierDates,
  framesOf,
  mooringSeries,
  type FrameRef,
} from "@/lib/ocean/forecast-timeline"
import {
  cellIndex,
  formatLatLng,
  locateCell,
  nearestDataCell,
} from "@/lib/ocean/grid"
import { hold } from "@/lib/ocean/held"
import { cellsIn } from "@/lib/ocean/model-check"
import { nights } from "@/lib/ocean/sun"
import { FEET, signedFeet, tideTrend } from "@/lib/ocean/tide"
import { KNOTS, windAt, windText } from "@/lib/ocean/wind"
import ColorLegend from "@/components/charts/color-legend"
import HoverStrip from "@/components/charts/hover-strip"
import TimelineStrip from "@/components/charts/timeline-strip"
import type { MapPosition } from "@/components/map/deck/field-map"
import { MapPanel } from "@/components/map/map-panel"
import { ModelCheckNote, useModelCheck } from "@/components/map/model-check"
import {
  checkSpec,
  DRIFT_CHECK,
} from "@/app/interactive/ocean/_shared/modelCheck"
import PanelButton from "@/app/interactive/ocean/_shared/PanelButton"
import { useReducedMotion } from "@/app/interactive/ocean/_shared/useReducedMotion"
import { playRange } from "@/app/interactive/ocean/forecast/auto-range"
import { useForecastClock } from "@/app/interactive/ocean/forecast/useForecastPlayback"
import {
  formatValue,
  levelLabel,
  variableById,
} from "@/app/interactive/ocean/forecast/variables"

import {
  buildDrifters,
  driftersAt,
  metresBetween,
  trailOf,
  type DrifterSet,
  type TrackJson,
} from "./drifters"
import { explorerLink } from "./explorer-link"
import { isobaths as isobathsOf } from "./isobaths"
import { aspectOf, closeUpHeight, FILL_ZOOM, mapHeight } from "./map-height"
import MovieMap from "./MovieMap"
import { DRIFTER_FILES, type MovieInset, type MovieSpec } from "./movies"

const HOUR_MS = 3_600_000
const NO_INSETS: MovieInset[] = []
const PACIFIC = "America/Los_Angeles"
const pacific = (options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat("en-US", { timeZone: PACIFIC, ...options })
const labelFormat = pacific({ weekday: "short", hour: "numeric" })
const dateFormat = pacific({ month: "short", day: "numeric" })
const longFormat = pacific({
  weekday: "long",
  month: "long",
  day: "numeric",
  hour: "numeric",
  timeZoneName: "short",
})
const weekdayFormat = pacific({ weekday: "short", day: "numeric" })
const hourOfDay = pacific({ hour: "numeric", hourCycle: "h23" })
/** A window's padding and the map's latitude scale, px */
const MAP_FRAME = 20 + 18
/** The narrowest the column beside the map may be, px, and the widest where the map can use the rest */
const SIDE_MIN = 280
const SIDE_MAX = 380
/** The map's window beside the charts is at least this wide, px */
const MAP_MIN = 284
const GAP = 12
/** Figures at least this wide have a column beside the map, px */
const SIDE_FROM = 560
/** ... and this wide, one for the close-ups and another for the charts */
const THREE_FROM = 660
/** The forecast's name: its date as LiveOcean writes it, not a time */
const forecastDate = new Intl.DateTimeFormat("en-US", {
  month: "long",
  day: "numeric",
  timeZone: "UTC",
})
/** Hours of track drawn behind each drifter */
const TRAIL_HOURS = 6
/** Frames fetched side by side */
const CONCURRENCY = 6

const SWR_ONCE = { revalidateOnFocus: false, refreshInterval: 30 * 60_000 }

async function loadDrifters(
  id: keyof typeof DRIFTER_FILES
): Promise<DrifterSet> {
  const get = async (file: string) => {
    const res = await fetch(`/api/liveocean-web/${file}`)
    if (!res.ok) throw new Error(`${res.status} for ${file}`)
    return res.json()
  }
  const { tracks, times } = DRIFTER_FILES[id]
  const [t, h] = await Promise.all([
    get(tracks) as Promise<TrackJson[]>,
    get(times) as Promise<{ t: string[] }[]>,
  ])
  return buildDrifters(t, h[0].t)
}

/** Depth of the sea floor on the whole region's grid, m */
async function loadDepth(): Promise<Float32Array> {
  const [manifest, bytes] = await Promise.all([
    fetchHypoxiaManifest(),
    fetchHypoxiaDepth(),
  ])
  const table = decodeTable(manifest.depth.encoding)
  return Float32Array.from(bytes, (q) => table[q])
}

/**
 * Fetches every frame of a movie, starting at `from` and working outwards.
 * Returns how many have arrived and how many failed.
 */
function useFrames(
  refs: FrameRef[],
  region: string,
  variable: string,
  level: string,
  from: number
) {
  const [loaded, setLoaded] = useState(0)
  const [failed, setFailed] = useState(0)
  const fromRef = useRef(from)
  useEffect(() => {
    fromRef.current = from
  }, [from])
  useEffect(() => {
    if (!refs.length) return
    let cancelled = false
    const first = Math.max(
      0,
      refs.findIndex((r) => r.hour >= fromRef.current)
    )
    const order = [...refs.slice(first), ...refs.slice(0, first).reverse()]
    let have = 0
    let bad = 0
    let next = 0
    const report = () => {
      if (!cancelled) {
        setLoaded(have)
        setFailed(bad)
      }
    }
    const worker = async () => {
      while (!cancelled && next < order.length) {
        const r = order[next++]
        const key = { region, variable, level, step: r.step }
        if (peekFrame(r.manifest, key) instanceof Uint8Array) {
          have++
          continue
        }
        try {
          await loadFrame(r.manifest, key)
          have++
        } catch {
          bad++
        }
        report()
      }
    }
    report()
    void Promise.all(Array.from({ length: CONCURRENCY }, worker)).then(report)
    return () => {
      cancelled = true
    }
  }, [refs, region, variable, level])
  return { loaded, failed }
}

/**
 * One of LiveOcean's forecast movies as an interactive figure: the map (and
 * for the bloom bulletin's movie, two close-ups), with the sea level at the
 * mooring underneath as the time slider, as in the movies.
 */
export default function MovieView({ spec }: { spec: MovieSpec }) {
  const reducedMotion = useReducedMotion()
  const figureRef = useRef<HTMLElement>(null)
  const [figureWidth, setFigureWidth] = useState(0)
  useEffect(() => {
    const el = figureRef.current
    if (!el) return
    const observer = new ResizeObserver(([entry]) =>
      setFigureWidth(entry.contentRect.width)
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const viewportHeight = useViewportHeight()
  const { data: latest, error: latestError } = useSWR<ForecastManifest>(
    "forecast/latest",
    fetchLatestForecast,
    SWR_ONCE
  )

  const { data: drifterSet, error: drifterError } = useSWR(
    spec.drifters ? ["drifters", spec.drifters] : null,
    () => loadDrifters(spec.drifters!),
    SWR_ONCE
  )
  // LiveOcean posts some drifters later in the day than the forecast, so
  // until then they are the day before's: the movie follows them
  const drifterLag =
    latest && drifterSet ? daysBefore(latest, drifterSet.times[0]) : 0
  const waitForDrifters = !!spec.drifters && !drifterSet && !drifterError

  // Earlier forecasts, for a movie that starts before the latest one
  const pastDays = Math.max(spec.pastDays ?? 0, drifterLag)
  const { data: earlier } = useSWR(
    latest && pastDays ? ["forecast-earlier", latest.date, pastDays] : null,
    () =>
      Promise.all(
        earlierDates(latest!.date, pastDays).map((d) =>
          fetchForecastManifest(d).catch(() => null)
        )
      ),
    SWR_ONCE
  )
  const timeline = useMemo(() => {
    if (!latest || waitForDrifters || (pastDays && !earlier)) return null
    const hours = latest.regions.full?.series.temp?.surface?.hours ?? []
    const last = hours.length ? Math.round(hours[hours.length - 1]) : 72
    return buildTimeline(latest, earlier ?? [], last)
  }, [latest, earlier, pastDays, waitForDrifters])

  const { data: moorings } = useSWR(
    timeline
      ? ["forecast-moorings", ...timeline.parts.map((p) => p.manifest.date)]
      : null,
    () =>
      Promise.all(
        timeline!.parts.map((p) => fetchMoorings(p.manifest).catch(() => null))
      ),
    SWR_ONCE
  )
  const series = useMemo(
    () =>
      timeline && moorings
        ? mooringSeries(timeline, moorings, spec.mooring)
        : null,
    [timeline, moorings, spec.mooring]
  )
  const mooring = moorings
    ?.map((m) => m?.moorings[spec.mooring])
    .findLast((m) => m)

  const { data: grid } = useSWR(
    latest ? ["forecast-grid", latest.date, spec.region] : null,
    () => fetchForecastGrid(latest!, spec.region),
    SWR_ONCE
  )
  // The movie's area, where the forecast has cells
  const bounds = useMemo(() => {
    if (!grid) return spec.bounds ?? null
    const g = grid.bounds
    const b = spec.bounds ?? g
    return {
      west: Math.max(b.west, g.west),
      south: Math.max(b.south, g.south),
      east: Math.min(b.east, g.east),
      north: Math.min(b.north, g.north),
    }
  }, [grid, spec.bounds])

  const { data: depth } = useSWR(
    spec.isobaths?.length && spec.region === "full" ? "ocean/depth" : null,
    loadDepth,
    SWR_ONCE
  )
  const isobaths = useMemo(
    () =>
      grid && depth && spec.isobaths && depth.length === grid.rows * grid.cols
        ? isobathsOf(depth, grid, spec.isobaths)
        : undefined,
    [grid, depth, spec.isobaths]
  )

  // ------------------------------------------------------------------ time

  const last = timeline?.last ?? 72
  const start = timeline?.start ?? 0
  const [now] = useState(() => Date.now())
  const nowHour = timeline ? (now - start) / HOUR_MS : -1
  // The hours the movie plays: all of them, or the drifters' for the currents
  const [first, final] = useMemo((): [number, number] => {
    if (!drifterSet || !timeline) return [0, last]
    const times = drifterSet.times
    const a = Math.ceil((times[0] - start) / HOUR_MS)
    const b = Math.floor((times[times.length - 1] - start) / HOUR_MS)
    return a <= b && b >= 0 && a <= last
      ? [Math.max(0, a), Math.min(last, b)]
      : [0, last]
  }, [drifterSet, timeline, start, last])
  const clampHour = (h: number) => Math.min(final, Math.max(first, h))
  const [chosenHour, setChosenHour] = useState<number | null>(null)
  // Until one is chosen, the hour nearest now
  const hour =
    chosenHour !== null ? clampHour(chosenHour) : clampHour(Math.round(nowHour))
  const time = start + hour * HOUR_MS

  const isField = spec.variable !== "speed"
  const measured = useModelCheck(isField)
  const variable = isField ? variableById(spec.variable) : null
  const refs = useMemo(
    () =>
      timeline && variable
        ? framesOf(timeline, spec.region, variable.id, spec.level)
        : [],
    [timeline, variable, spec.region, spec.level]
  )
  const refHours = useMemo(() => refs.map((r) => r.hour), [refs])
  const { loaded, failed } = useFrames(
    refs,
    spec.region,
    spec.variable,
    spec.level,
    hour
  )

  const keyOf = (r: FrameRef) => ({
    region: spec.region,
    variable: spec.variable,
    level: spec.level,
    step: r.step,
  })
  const bytesAt = (r: FrameRef | undefined) => {
    if (!r) return null
    const b = peekFrame(r.manifest, keyOf(r))
    return b instanceof Uint8Array ? b : null
  }
  const ready = useCallback(
    (h: number) => {
      if (!isField) return !!drifterSet || !!drifterError
      if (!refs.length) return false
      const { step, next } = bracket(refHours, h)
      const a = refs[step]
      const b = refs[next]
      return (
        peekFrame(a.manifest, {
          region: spec.region,
          variable: spec.variable,
          level: spec.level,
          step: a.step,
        }) instanceof Uint8Array &&
        peekFrame(b.manifest, {
          region: spec.region,
          variable: spec.variable,
          level: spec.level,
          step: b.step,
        }) instanceof Uint8Array
      )
    },
    // `loaded` changes as frames arrive
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isField, drifterSet, drifterError, refs, refHours, spec, loaded]
  )

  const [playing, setPlaying] = useState(false)
  // The movies play on arrival, unless the reader asks for less motion
  const autoplayed = useRef(false)
  const dataReady = timeline && ready(hour)
  useEffect(() => {
    if (autoplayed.current || reducedMotion || !dataReady) return
    autoplayed.current = true
    setPlaying(true)
  }, [dataReady, reducedMotion])
  // The clock counts from the first hour played, so it loops back to it
  const setHour = useCallback((h: number) => setChosenHour(h + first), [first])
  const readyFrom = useCallback((h: number) => ready(h + first), [ready, first])
  const { waiting } = useForecastClock({
    playing,
    hour: hour - first,
    setHour,
    lastHour: final - first,
    ready: readyFrom,
  })
  const goTo = (h: number) => {
    setPlaying(false)
    setChosenHour(clampHour(h))
  }

  // ---------------------------------------------------------------- field

  const {
    step: aStep,
    next: bStep,
    blend,
  } = bracket(refHours.length ? refHours : [0], hour)
  const aRef = refs[aStep]
  const bRef = refs[bStep]
  const aBytes = bytesAt(aRef)
  const bBytes = bytesAt(bRef)
  const encodingOf = (r: FrameRef) =>
    r.manifest.variables[spec.variable].encoding
  const values = aBytes && aRef ? decodeFrame(aBytes, encodingOf(aRef)) : null
  const valuesNext =
    bBytes && bRef && bRef !== aRef
      ? decodeFrame(bBytes, encodingOf(bRef))
      : null

  // Colours fitted to the movie's area over all its hours, once they are in
  const allIn = refs.length > 0 && loaded + failed >= refs.length
  const fitted = useMemo(() => {
    if (!allIn || !grid || !bounds || !variable || spec.range) return null
    if (variable.id === "ARAG") return null
    const frames = refs
      .map((r) => peekFrame(r.manifest, keyOf(r)))
      .filter((b): b is Uint8Array => b instanceof Uint8Array)
    return frames.length
      ? playRange(
          frames,
          refs[0].manifest.variables[variable.id].encoding,
          grid,
          bounds
        )
      : null
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allIn, grid, bounds, variable, spec.range, refs])
  const fieldScale = useMemo<ColorScale | null>(() => {
    if (!variable || !latest) return null
    const own =
      latest.regions[spec.region]?.series[variable.id]?.[spec.level]?.range
    const range =
      spec.range ??
      (variable.id === "ARAG" ? variable.range : null) ??
      fitted ??
      own ??
      variable.range
    return makeColorScale(variable.ramp(), range, variable.transform)
  }, [variable, latest, spec.region, spec.level, spec.range, fitted])

  const contour =
    variable?.threshold && variable.id === "oxygen"
      ? { threshold: variable.threshold.value }
      : null

  // -------------------------------------------------------------- drifters

  const drifterSpan = drifterSet
    ? [drifterSet.times[0], drifterSet.times[drifterSet.times.length - 1]]
    : null
  const drifterNow = useMemo(
    () => (drifterSet ? driftersAt(drifterSet, time) : []),
    [drifterSet, time]
  )
  const speedScale = useMemo(() => {
    if (!drifterSet) return null
    // The fastest drifters (98th percentile over the three days) set the top
    const speeds: number[] = []
    for (let h = 0; h < drifterSet.times.length - 1; h += 3)
      for (const d of driftersAt(drifterSet, drifterSet.times[h]))
        speeds.push(d.speed)
    speeds.sort((a, b) => a - b)
    const top = speeds.length ? speeds[Math.floor(speeds.length * 0.98)] : 1
    return makeColorScale(sequential("oranges"), [
      0,
      Math.max(0.5, Math.ceil(top * 4) / 4),
    ])
  }, [drifterSet])
  const drifters = useMemo(
    () =>
      drifterSet && speedScale
        ? {
            now: drifterNow,
            trails: drifterNow.map((d) => ({
              path: trailOf(drifterSet, d.index, time, TRAIL_HOURS),
              speed: d.speed,
            })),
            scale: speedScale,
          }
        : null,
    [drifterSet, drifterNow, speedScale, time]
  )

  // ------------------------------------------------------------ readouts

  const [pointed, setPointed] = useState<number | null>(null)
  // The point charted beside the map: the mooring until the reader picks one
  const [picked, setPicked] = useState<MapPosition | null>(null)
  const [pickedDrifter, setPickedDrifter] = useState<number | null>(null)
  const valueAt = (at: MapPosition) => {
    if (!grid || !aRef || !aBytes) return null
    const cell = locateCell(grid, at.lat, at.lng)
    if (!cell) return null
    const i = cellIndex(grid, cell)
    const a = cellValue(aBytes, encodingOf(aRef), i)
    const b = bBytes && bRef ? cellValue(bBytes, encodingOf(bRef), i) : a
    const v = blend && b === b ? a + (b - a) * blend : a
    return v === v ? v : null
  }
  const describe = (at: MapPosition, viewport: Viewport) => {
    if (variable) {
      const v = valueAt(at)
      if (v === null) return null
      return (
        <>
          <strong>{formatValue(variable, v)}</strong>
          <span className="block opacity-75">
            {levelLabel(spec.level)} {variable.label.toLowerCase()},{" "}
            {formatLatLng(at.lat, at.lng)}
          </span>
        </>
      )
    }
    // The drifter nearest the pointer, within a few pixels
    const best = nearestDrifter(drifterNow, at, viewport)
    if (!best) return null
    const travelled = drifterSet && trailDistance(drifterSet, best.index, time)
    return (
      <>
        <strong>
          {best.speed.toFixed(2)} m/s ({(best.speed * KNOTS).toFixed(1)} knots)
        </strong>
        <span className="block opacity-75">
          Drifter heading {headingOf(best.u, best.v)}
          {travelled
            ? `, ${(travelled / 1000).toFixed(1)} km since release`
            : ""}
        </span>
      </>
    )
  }

  const wind = series ? windAt(series.wind, hour) : null
  const seaLevel = series?.zeta[Math.round(hour)]

  // ------------------------------------------------------------- the strip

  const times = useMemo(
    () => Array.from({ length: last + 1 }, (_, h) => start + h * HOUR_MS),
    [last, start]
  )
  const ticks = useMemo(
    () =>
      times
        .filter(
          (t, h) =>
            h >= first && h <= final && Number(hourOfDay.format(t)) === 0
        )
        .map((t) => ({ time: t, label: weekdayFormat.format(t) })),
    [times, first, final]
  )
  const sun: [number, number] = mooring
    ? [mooring.lat, mooring.lon]
    : [47.6, -122.34]
  const bands = useMemo(
    () =>
      times.length > 1 ? nights(times[0], times[times.length - 1], ...sun) : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [times, sun[0], sun[1]]
  )
  const feet = useMemo(() => series?.zeta.map((z) => z * FEET), [series])

  // ------------------------------------------------------------- display

  const scale = isField ? fieldScale : speedScale
  const legendTitle = variable
    ? `${levelLabel(spec.level)} ${variable.label.toLowerCase()}`
    : "Surface current speed"
  const units = variable ? variable.units : "m/s"
  const pointedValue = pointed
  const legend = scale && (
    <>
      <p className="mb-1 leading-tight font-semibold">{legendTitle}</p>
      <ColorLegend
        scale={scale}
        units={units}
        format={(v) =>
          variable
            ? v.toFixed(
                Math.max(0, variable.digits - (Math.abs(v) >= 100 ? 1 : 0))
              )
            : v.toFixed(2)
        }
        marker={pointedValue}
        marks={variable?.threshold ? [variable.threshold.value] : undefined}
      />
    </>
  )

  const stamp = latest ? `f${latest.date.replaceAll("-", ".")}` : undefined
  const loading = !timeline || (isField ? !values : !drifterSet)
  const status = latestError
    ? "The forecast could not be loaded."
    : failed && !values
      ? "Couldn't load this hour"
      : waiting || loading
        ? "Loading…"
        : `${dateFormat.format(time)} · ${relativeLabel(time, now)}`

  const outsideDrifters =
    !isField && drifterSpan && (time < drifterSpan[0] || time > drifterSpan[1])

  // The followed drifter, ringed on the map
  const followedNow =
    pickedDrifter !== null
      ? drifterNow.find((d) => d.index === pickedDrifter)
      : undefined
  const followed = followedNow
    ? { lat: followedNow.lat, lng: followedNow.lon }
    : null

  const mapProps = {
    grid,
    values: hold(values),
    valuesNext: hold(valuesNext),
    blend: valuesNext ? blend : 0,
    scale: fieldScale,
    contour,
    isobaths,
    describe,
    onPoint: (at: MapPosition | null) =>
      setPointed(at && variable ? valueAt(at) : null),
    onPick: (at: MapPosition, viewport: Viewport | null) => {
      if (variable) {
        setPicked(valueAt(at) !== null ? at : null)
        return
      }
      const d = viewport && nearestDrifter(drifterNow, at, viewport)
      setPickedDrifter(d ? d.index : null)
    },
    picked: variable ? (picked ?? null) : followed,
  }

  // The map's quantity through the forecast at the picked point (or the
  // mooring); for the currents, the picked drifter's speed (or all of theirs)
  const chartAt =
    picked ?? (mooring ? { lat: mooring.lat, lng: mooring.lon } : null)
  const pointSeries = useMemo(() => {
    const n = last + 1
    if (variable) {
      if (!grid || !chartAt || !refs.length) return null
      const first = refs.map((r) => bytesAt(r)).find((b) => b)
      if (!first) return null
      const cell = nearestDataCell(
        grid,
        chartAt.lat,
        chartAt.lng,
        (c) => first[cellIndex(grid, c)] !== NO_DATA,
        3
      )
      if (!cell) return null
      const i = cellIndex(grid, cell)
      const atRefs = refs.map((r) => {
        const b = bytesAt(r)
        return b ? cellValue(b, encodingOf(r), i) : NaN
      })
      return Array.from({ length: n }, (_, h) =>
        interpolateAt(refHours, atRefs, h)
      )
    }
    if (!drifterSet) return null
    return Array.from({ length: n }, (_, h) => {
      const all = driftersAt(drifterSet, start + h * HOUR_MS)
      if (pickedDrifter !== null) {
        const d = all.find((x) => x.index === pickedDrifter)
        return d ? d.speed : NaN
      }
      return all.length
        ? all.reduce((a, d) => a + d.speed, 0) / all.length
        : NaN
    })
    // `loaded` changes as frames arrive
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    variable,
    grid,
    chartAt?.lat,
    chartAt?.lng,
    refs,
    refHours,
    loaded,
    drifterSet,
    pickedDrifter,
    start,
    last,
  ])

  const insets = spec.insets ?? NO_INSETS
  // The charts go beside the map when there is room, and the map is only as
  // tall as leaves the text below in sight
  const aspect = bounds ? aspectOf(bounds) : 0.6
  const side = figureWidth >= SIDE_FROM
  const three = insets.length > 0 && figureWidth >= THREE_FROM
  const maxHeight = mapHeight(
    viewportHeight,
    !side ? "stacked" : insets.length && !three ? "charts-below" : "beside"
  )
  const mapWidth = Math.round((maxHeight - 20) * aspect) + MAP_FRAME
  // Wider than that by as much as the map can be zoomed in to fill it, but
  // never so wide that the column beside it is too narrow to read
  const filledWidth = (mapWidth - MAP_FRAME) * FILL_ZOOM + MAP_FRAME
  const mainWidth = Math.min(
    Math.max(
      mapWidth,
      MAP_MIN,
      Math.min(filledWidth, figureWidth - SIDE_MAX - GAP)
    ),
    figureWidth - SIDE_MIN - GAP
  )
  const columns = three
    ? "minmax(0, 7fr) minmax(0, 5fr) minmax(0, 7fr)"
    : `${mainWidth}px minmax(0, 1fr)`

  // Only rendered in the browser (ForecastMovie), so there is a window
  const [more] = useState(() =>
    explorerLink(spec, { width: innerWidth, height: innerHeight })
  )

  const main = (
    <MovieWindow
      title={spec.title}
      action={
        <Link
          href={more.href}
          title={`View more: ${more.about}`}
          aria-label={`View more: ${more.about}`}
          className="shrink-0 text-sm underline underline-offset-2 hover:no-underline"
          data-testid="view-more"
        >
          View more
        </Link>
      }
    >
      {bounds ? (
        <MovieMap
          {...mapProps}
          bounds={bounds}
          label={`${spec.title}: map`}
          mooring={mooring ? { ...mooring, knots: mooring.knots } : null}
          wind={wind}
          drifters={drifters}
          insets={insets}
          legend={legend}
          stamp={stamp}
          maxHeight={maxHeight}
          opensFilled
        />
      ) : (
        <MapSkeleton height={maxHeight} />
      )}
    </MovieWindow>
  )

  const closeUps = insets.map((inset) => (
    <MovieWindow key={inset.id} title={inset.label} color={inset.color}>
      <MovieMap
        {...mapProps}
        bounds={inset.bounds}
        label={`${spec.title}: close-up of ${inset.label}`}
        star={inset.star}
        showScale={false}
        maxHeight={side ? closeUpHeight(maxHeight) : 240}
      />
    </MovieWindow>
  ))

  const here =
    mooring && variable ? valueAt({ lat: mooring.lat, lng: mooring.lon }) : null
  const timeWindow = (
    <MovieWindow
      title={
        mooring
          ? `Sea surface height and wind ${mooring.label}`
          : "Sea surface height"
      }
    >
      <MapPanel className="flex flex-1 flex-col rounded border-0 bg-transparent px-1 py-1">
        <div className="flex items-center gap-3">
          <div className="flex shrink-0 items-center gap-1">
            <PanelButton
              aria-label="Previous hour"
              onClick={() => goTo(Math.round(hour) - 1)}
            >
              <FaChevronLeft />
            </PanelButton>
            <PanelButton
              aria-label={playing ? "Pause" : "Play the forecast"}
              aria-pressed={playing}
              data-testid="play-button"
              onClick={() => setPlaying((p) => !p)}
              className="h-8 min-w-9"
            >
              {playing ? <FaPause /> : <FaPlay />}
            </PanelButton>
            <PanelButton
              aria-label="Next hour"
              onClick={() => goTo(Math.round(hour) + 1)}
            >
              <FaChevronRight />
            </PanelButton>
          </div>
          <div className="min-w-0 leading-tight">
            <strong className="block text-sm" data-testid="time-label">
              {timeline ? labelFormat.format(time) : "Forecast"}
            </strong>
            <span className="block text-[11px] opacity-80">{status}</span>
          </div>
        </div>
        <div className="mt-2 flex flex-1 flex-col">
          <HoverStrip
            className="flex flex-1 flex-col"
            range={[first, final]}
            describe={(i) => {
              const z = feet?.[i]
              const w = series ? windAt(series.wind, i) : null
              return (
                <>
                  <strong className="block">
                    {longFormat.format(times[i])}
                  </strong>
                  {z !== undefined && z === z && (
                    <span className="block">Sea level {signedFeet(z)}</span>
                  )}
                  {w && <span className="block">Wind {windText(w)}</span>}
                </>
              )
            }}
          >
            <TimelineStrip
              fill
              times={times.length > 1 ? times : [0, 1]}
              values={feet}
              range={[first, final]}
              selectedIndex={Math.round(hour)}
              onSelectIndex={goTo}
              marker={
                nowHour >= 0 && nowHour <= last
                  ? { time: now, label: "Now" }
                  : undefined
              }
              bands={bands}
              ticks={ticks}
              label="Hour of the forecast"
              formatValue={(v) => `${v.toFixed(1)} ft`}
              formatTime={(t) => longFormat.format(t)}
            />
          </HoverStrip>
        </div>
      </MapPanel>
      <dl
        className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 px-1 text-xs"
        aria-live="polite"
      >
        <dt className="text-muted-foreground">Sea level</dt>
        <dd className="tabular-nums">
          {seaLevel !== undefined && seaLevel === seaLevel
            ? `${signedFeet(seaLevel * FEET)}${tideTrend(series?.zeta, Math.round(hour))}`
            : "–"}
        </dd>
        <dt className="text-muted-foreground">Wind</dt>
        <dd className="tabular-nums">{wind ? windText(wind) : "–"}</dd>
        {variable && (
          <>
            <dt className="text-muted-foreground">
              {levelLabel(spec.level)} {variable.label.toLowerCase()}
            </dt>
            <dd className="tabular-nums">
              {here !== null ? formatValue(variable, here) : "–"}
            </dd>
          </>
        )}
        {outsideDrifters && drifterSpan && (
          <>
            <dt className="text-muted-foreground">Drifters</dt>
            <dd>
              only from {longFormat.format(drifterSpan[0])} to{" "}
              {longFormat.format(drifterSpan[1])}
            </dd>
          </>
        )}
      </dl>
    </MovieWindow>
  )

  const pointTitle = variable
    ? `${levelLabel(spec.level)} ${variable.label.toLowerCase()} ${
        picked
          ? `at ${formatLatLng(picked.lat, picked.lng)}`
          : mooring
            ? `at the mooring`
            : ""
      }`
    : pickedDrifter !== null
      ? "Speed of the circled drifter"
      : "Average speed of the drifters"
  const pointWindow = (
    <MovieWindow title={pointTitle}>
      <MapPanel className="flex flex-1 flex-col rounded border-0 bg-transparent px-1 py-1">
        <TimelineStrip
          fill
          times={times.length > 1 ? times : [0, 1]}
          values={pointSeries ?? undefined}
          range={[first, final]}
          selectedIndex={Math.round(hour)}
          onSelectIndex={goTo}
          bands={bands}
          ticks={ticks}
          label={pointTitle}
          minSpan={
            variable ? (variable.range[1] - variable.range[0]) / 10 : 0.2
          }
          formatValue={(v) =>
            variable ? formatValue(variable, v) : `${v.toFixed(2)} m/s`
          }
          formatTime={(t) => longFormat.format(t)}
        />
      </MapPanel>
      <p className="mt-1 flex items-baseline justify-between gap-2 px-1 text-xs text-muted-foreground">
        <span>
          {variable
            ? "Click the map to chart another place."
            : "Click a drifter to follow it."}{" "}
          Zoom and drag to look around.
        </span>
        {(picked || pickedDrifter !== null) && (
          <button
            type="button"
            className="shrink-0 underline underline-offset-2 hover:text-foreground"
            onClick={() => {
              setPicked(null)
              setPickedDrifter(null)
            }}
          >
            {variable ? "Back to the mooring" : "All drifters"}
          </button>
        )}
      </p>
    </MovieWindow>
  )

  // The model against measurements in the movie's water
  const checked = checkSpec({
    variable: spec.variable,
    level: spec.level,
    month: new Date(time).getUTCMonth() + 1,
    isForecast: true,
  })
  const modelCheck = (
    <ModelCheckNote
      check={measured}
      cells={
        measured
          ? spec.bounds
            ? cellsIn(measured, spec.bounds)
            : measured.cells
          : null
      }
      spec={isField ? checked : { question: null, note: DRIFT_CHECK }}
    />
  )

  const caption = (
    <figcaption className="text-xs leading-relaxed text-muted-foreground">
      {latest
        ? `LiveOcean's forecast of ${forecastDate.format(Date.parse(`${latest.date}T12:00:00Z`))}, hour by hour${
            variable && refs.length && refs.length < (last + 1) / 2
              ? " (this quantity is forecast every 4 hours, and blended between)"
              : ""
          }. `
        : ""}
      The dot is the mooring; the circle&apos;s radius is {mooring?.knots ?? 20}{" "}
      knots of wind, and the arrow points the way the wind blows
      {series?.wind?.station
        ? ` (National Weather Service forecast, and ${series.wind.station.name} for the hours before it)`
        : " (National Weather Service forecast)"}
      .
      {spec.isobaths?.length
        ? ` The black line${spec.isobaths.length > 1 ? "s are" : " is"} the ${spec.isobaths.join(" and ")} m depth contour${spec.isobaths.length > 1 ? "s" : ""}.`
        : ""}
      {contour ? " Hypoxic water (under 2 mg/L) is outlined." : ""}
      {spec.note ? ` ${spec.note}` : ""}
      {drifterSet && drifterLag > 0
        ? ` These drifters are from the forecast of ${forecastDate.format(drifterSet.times[0])}, the newest LiveOcean has posted.`
        : ""}
      {timeline && pastDays && timeline.parts.length > 1
        ? timeline.parts.length > 2
          ? ` The first ${timeline.parts.length - 1} days are from the forecasts made on those days.`
          : " The first day is from the forecast made that day."
        : ""}
    </figcaption>
  )

  return (
    <figure
      ref={figureRef}
      className="not-prose my-4 flex flex-col gap-3"
      aria-label={spec.title}
      data-testid="forecast-movie"
    >
      {side ? (
        <div className="grid gap-3" style={{ gridTemplateColumns: columns }}>
          {main}
          {insets.length > 0 && (
            <div className="flex min-w-0 flex-col gap-3">{closeUps}</div>
          )}
          {(three || !insets.length) && (
            <div className="flex min-w-0 flex-col gap-3">
              {timeWindow}
              {pointWindow}
            </div>
          )}
        </div>
      ) : (
        <>
          {main}
          {insets.length > 0 && (
            <div className="grid grid-cols-2 gap-3">{closeUps}</div>
          )}
          {timeWindow}
          {pointWindow}
        </>
      )}
      {side && insets.length > 0 && !three && (
        <div className="grid grid-cols-2 gap-3">
          {timeWindow}
          {pointWindow}
        </div>
      )}
      {modelCheck}
      {caption}
    </figure>
  )
}

function nearestDrifter<T extends { lon: number; lat: number }>(
  drifters: T[],
  at: MapPosition,
  viewport: Viewport
): T | null {
  const [px, py] = viewport.project([at.lng, at.lat])
  let best: T | null = null
  let bestD = 12 * 12
  for (const d of drifters) {
    const [x, y] = viewport.project([d.lon, d.lat])
    const dd = (x - px) ** 2 + (y - py) ** 2
    if (dd < bestD) {
      bestD = dd
      best = d
    }
  }
  return best
}

function relativeLabel(t: number, now: number) {
  const h = Math.round((t - now) / HOUR_MS)
  if (h === 0) return "now"
  const d = Math.abs(h)
  const span = d >= 48 ? `${Math.round(d / 24)} days` : `${d} h`
  return h > 0 ? `in ${span}` : `${span} ago`
}

const HEADINGS = [
  "north",
  "northeast",
  "east",
  "southeast",
  "south",
  "southwest",
  "west",
  "northwest",
]
function headingOf(u: number, v: number) {
  const a = (Math.atan2(u, v) * 180) / Math.PI
  return HEADINGS[Math.round(((a + 360) % 360) / 45) % 8]
}

function trailDistance(set: DrifterSet, index: number, time: number) {
  const path = trailOf(set, index, time, set.times.length)
  let d = 0
  for (let i = 1; i < path.length; i++)
    d += metresBetween(path[i - 1][0], path[i - 1][1], path[i][0], path[i][1])
  return d
}

/** A window of the figure: a frame with a title, as the movies' panels */
function MovieWindow({
  title,
  color,
  action,
  children,
}: {
  title: string
  color?: string
  /** a link at the end of the title's line */
  action?: React.ReactNode
  children: React.ReactNode
}) {
  return (
    <section
      aria-label={title}
      className="flex min-w-0 flex-1 flex-col rounded-md border bg-card p-2 shadow-sm"
      style={color ? { borderColor: color, borderWidth: 2 } : undefined}
    >
      <div className="mb-1.5 flex items-baseline justify-between gap-3 px-1">
        {/* The map's title is the page's too: one line of it will do */}
        <h3
          className={`text-sm font-semibold ${action ? "min-w-0 truncate" : ""}`}
          title={action ? title : undefined}
        >
          {title}
        </h3>
        {action}
      </div>
      {children}
    </section>
  )
}

function MapSkeleton({ height }: { height: number }) {
  return <div className="animate-pulse rounded bg-muted" style={{ height }} />
}

/**
 * The window's height, px. The document element's, not innerHeight, which
 * changes as a phone's address bar hides: the maps would resize on scrolling.
 */
function useViewportHeight() {
  const [height, setHeight] = useState(
    () => document.documentElement.clientHeight
  )
  useEffect(() => {
    const update = () => setHeight(document.documentElement.clientHeight)
    window.addEventListener("resize", update)
    return () => window.removeEventListener("resize", update)
  }, [])
  return height
}
