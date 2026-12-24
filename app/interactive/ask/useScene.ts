"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import useSWR from "swr"

import {
  divergingBlueRed,
  makeColorScale,
  type ColorScale,
} from "@/lib/ocean/colormap"
import {
  bracket,
  decodeFrame,
  fetchForecastGrid,
  fetchLatestForecast,
  loadFrame,
  peekFrame,
  type ForecastManifest,
} from "@/lib/ocean/forecast"
import type { OceanGrid } from "@/lib/ocean/grid"
import { hold } from "@/lib/ocean/held"
import { regionAt } from "@/lib/places/regions"
import {
  loadDrifters,
  type DrifterSet,
} from "@/components/forecast-movie/drifters"
import type { DrifterSetId } from "@/components/forecast-movie/movies"
import { useReducedMotion } from "@/app/interactive/ocean/_shared/useReducedMotion"
import { playRange } from "@/app/interactive/ocean/forecast/auto-range"
import {
  defaultRange,
  variableById,
} from "@/app/interactive/ocean/forecast/variables"

import { reachKm, weightsRound } from "./reach"
import {
  boundsOf,
  boundsRound,
  circleRound,
  grow,
  type Circle,
  type Scene,
} from "./scenes"
import type { OceanWaters } from "./waters"

const HOUR_MS = 3_600_000
/** However long a scene's hours are, they play in about this long… */
const PLAY_MS = 9000
/** …but no more hours a second than this, or a tide is a flicker */
const MAX_HOURS_PER_S = 5
/** How long the end is held before it starts again */
const HOLD_MS = 1500
/** A long gap between animation frames (a hidden tab) must not skip hours */
const MAX_FRAME_MS = 100
/** Frames fetched side by side */
const CONCURRENCY = 6
/** The sea level is always coloured by at least this much either way, m */
const LEAST_TIDE_M = 1
/** So many drifters may be anywhere: the camera leaves the furthest out */
const LEFT_OUT = 0.05

const ONCE = { revalidateOnFocus: false } as const

/** A drifter's way through a scene: its hours are the scene's, from 0 */
export interface Drift {
  path: [number, number][]
  hours: number[]
}

/** The variable and level whose map a scene plays, if it does */
export const fieldOf = ({ layer, level = "surface" }: Scene) =>
  layer === "tide"
    ? { variable: "zeta", level: "surface" }
    : layer === "plumes"
      ? { variable: "salt", level: "surface" }
      : ["drifters", "arriving", "drifter", "samples", "place"].includes(layer)
        ? null
        : { variable: layer, level }

/** Which of the two forecasts of drifters covers a place */
export const drifterSetAt = ({ lat, lng }: Circle): DrifterSetId =>
  lat < 47.2 && lng < -123.5 ? "wgh0" : "PS"

/**
 * The drifters that are in some waters at a time or, `arriving`, that come
 * into them later, and their way from then on.
 */
export function driftsOf(
  set: DrifterSet,
  { layer, waters: ids }: Pick<Scene, "layer" | "waters">,
  waters: OceanWaters,
  from: number,
  to: number
): Drift[] {
  const wanted = new Set(ids)
  const isIn = (lng: number, lat: number) => {
    if (!wanted.size) return true
    const region = regionAt(waters.grid, lng, lat)
    return region !== null && wanted.has(region.id)
  }
  const first = Math.max(
    0,
    set.times.findLastIndex((time) => time <= from)
  )
  const after = set.times.findIndex((time) => time >= to)
  const last = after < 0 ? set.times.length - 1 : after
  const drifts: Drift[] = []
  set.lon.forEach((lon, i) => {
    const lat = set.lat[i]
    const path: [number, number][] = []
    const hours: number[] = []
    for (let h = first; h <= last; h++) {
      if (!Number.isFinite(lon[h]) || !Number.isFinite(lat[h])) break
      path.push([lon[h], lat[h]])
      hours.push((set.times[h] - from) / HOUR_MS)
    }
    if (path.length < 2) return
    const startsIn = isIn(...path[0])
    const isWanted =
      layer === "arriving"
        ? !startsIn && path.some(([lng, y]) => isIn(lng, y))
        : startsIn
    if (isWanted) drifts.push({ path, hours })
  })
  return drifts
}

/** Where a drifter is at an hour of its scene */
export function placeAt({ path, hours }: Drift, hour: number) {
  const { step, next, blend } = bracket(hours, hour)
  return path[step].map((x, k) => x + (path[next][k] - x) * blend) as [
    number,
    number,
  ]
}

/** Everything a scene needs, and its clock */
export function useScene(scene: Scene | null, waters: OceanWaters | null) {
  const reducedMotion = useReducedMotion()
  const field = scene && fieldOf(scene)
  const isDrift =
    scene !== null && ["drifters", "arriving", "drifter"].includes(scene.layer)

  const waterBounds = useMemo(
    () => (scene && waters ? boundsOf(waters, scene.waters) : null),
    [scene, waters]
  )

  // ── its hours ─────────────────────────────────────────────────────────────
  const from = scene?.from ? Date.parse(scene.from) : null
  const to = scene?.to ? Date.parse(scene.to) : null
  const span = from !== null && to !== null ? (to - from) / HOUR_MS : 0

  // ── a map of the forecast ─────────────────────────────────────────────────
  const manifest = useSWR(
    field ? "ask-forecast" : null,
    fetchLatestForecast,
    ONCE
  )
  const grid = useSWR(
    manifest.data ? ["ask-forecast-grid", manifest.data.date] : null,
    () => fetchForecastGrid(manifest.data!, "full"),
    ONCE
  )
  const series =
    field && manifest.data?.regions.full?.series[field.variable]?.[field.level]
  /** Hours from the forecast's start to the scene's */
  const offset =
    manifest.data && from !== null
      ? (from - Date.parse(manifest.data.start)) / HOUR_MS
      : 0
  const frames = useFrames(
    manifest.data,
    field,
    series ? series.hours : null,
    offset,
    span
  )
  const circle = useMemo(
    () => (waterBounds ? circleRound(waterBounds) : null),
    [waterBounds]
  )
  const variable = field && field.variable !== "zeta" ? field.variable : null
  const colours = useMemo((): ColorScale | null => {
    if (!field || !manifest.data || !series) return null
    const encoding = manifest.data.variables[field.variable].encoding
    // Fitted to the water shown, so that differences within it can be seen
    const here =
      frames.isWhole && grid.data && circle
        ? playRange(frames.bytes, encoding, grid.data, boundsRound(circle))
        : null
    if (!variable) {
      const [low, high] = here ?? series.range ?? [-2, 2]
      const most = Math.max(LEAST_TIDE_M, Math.abs(low), Math.abs(high))
      return makeColorScale(divergingBlueRed(), [-most, most])
    }
    const v = variableById(variable)
    return makeColorScale(
      v.ramp(),
      here ?? defaultRange(v, series.range),
      v.transform
    )
    // `field` is made anew at every render: `variable` stands for it
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [variable, scene, manifest.data, series, frames, grid.data, circle])

  // Only the waters it is about and what is next to them: the rest would draw
  // the eye away
  const [sample] = frames.bytes
  const within = useMemo(() => {
    if (!variable && scene?.layer !== "tide") return null
    if (!scene || !circle || !waters || !grid.data || !manifest.data || !sample)
      return null
    const { encoding } = manifest.data.variables[variable ?? "zeta"]
    return weightsRound(
      grid.data,
      decodeFrame(sample, encoding),
      waters,
      scene.waters,
      circle,
      reachKm(scene, circle)
    )
  }, [variable, scene, circle, waters, grid.data, manifest.data, sample])

  // ── drifters ──────────────────────────────────────────────────────────────
  // Single drifters come with their paths
  const setId =
    isDrift && !scene?.paths ? (circle ? drifterSetAt(circle) : "PS") : null
  const drifters = useSWR(
    setId ? ["ask-drifters", setId] : null,
    () => loadDrifters(setId!),
    ONCE
  )
  const drifts = useMemo(
    () =>
      scene?.paths
        ? scene.paths.map((path) => ({ path, hours: scene.hours ?? [] }))
        : isDrift && drifters.data && waters && from !== null && to !== null
          ? driftsOf(drifters.data, scene, waters, from, to)
          : null,
    [isDrift, drifters.data, waters, scene, from, to]
  )

  // ── the clock ─────────────────────────────────────────────────────────────
  const [clock, setClock] = useState({ key: "", hour: 0, playing: false })
  const key = scene?.key ?? ""
  if (clock.key !== key)
    setClock({ key, hour: 0, playing: !reducedMotion && span > 0 })
  const isReady = (hour: number) =>
    field ? frames.has(offset + hour) : !isDrift || drifts !== null
  const ready = useRef(isReady)
  useEffect(() => {
    ready.current = isReady
  })
  const { playing } = clock
  useEffect(() => {
    if (!playing || span <= 0) return
    // From the first frame on: its time can be before that of this effect
    let before: number | null = null
    let held = 0
    let raf = requestAnimationFrame(function tick(now) {
      const elapsed = Math.min(MAX_FRAME_MS, now - (before ?? now))
      before = now
      setClock((clock) => {
        if (clock.hour >= span) {
          held += elapsed
          if (held < HOLD_MS) return clock
          held = 0
          return { ...clock, hour: 0 }
        }
        const hour = Math.min(
          span,
          clock.hour +
            (elapsed / 1000) *
              Math.min(MAX_HOURS_PER_S, span / (PLAY_MS / 1000))
        )
        return ready.current(hour) ? { ...clock, hour } : clock
      })
      raf = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(raf)
  }, [playing, span, key])

  // ── where to look ─────────────────────────────────────────────────────────
  const error = (manifest.error ?? grid.error ?? drifters.error) as unknown
  const area = useMemo((): Circle | null => {
    // Single paths are looked at by themselves, not in all of the water they
    // start in
    if (scene?.paths) {
      const all = {
        west: Infinity,
        south: Infinity,
        east: -Infinity,
        north: -Infinity,
      }
      for (const [lng, lat] of scene.paths.flat()) grow(all, lng, lat)
      return circleRound(all)
    }
    if (!waterBounds) return null
    // The drifters' whole way, once it is known
    if (isDrift && !drifts && !error) return null
    if (!drifts?.length) return circleRound(waterBounds)
    const all = { ...waterBounds }
    const points = drifts.flatMap(({ path }) => path)
    const inner = (values: number[]) => {
      values.sort((a, b) => a - b)
      const out = drifts.length > 20 ? LEFT_OUT : 0
      return [
        values[Math.floor(out * (values.length - 1))],
        values[Math.ceil((1 - out) * (values.length - 1))],
      ]
    }
    const [west, east] = inner(points.map(([lng]) => lng))
    const [south, north] = inner(points.map(([, lat]) => lat))
    grow(all, west, south)
    grow(all, east, north)
    return circleRound(all)
  }, [waterBounds, isDrift, drifts, error, scene])

  const pair = field ? frames.at(offset + clock.hour) : null
  const encoding = field && manifest.data?.variables[field.variable].encoding
  return {
    /** Null until it is known, and for a scene of the whole map */
    area,
    isWaiting: Boolean(
      scene &&
      !error &&
      ((field && !(pair && grid.data)) || (isDrift && !drifts))
    ),
    error,
    map:
      pair && grid.data && encoding && colours
        ? {
            grid: grid.data as OceanGrid,
            scale: colours,
            // Held: the arrays are large, and React's dev build looks through
            // whatever a component is given (held.ts)
            values: hold(decodeFrame(pair.now, encoding)),
            valuesNext: hold(decodeFrame(pair.next, encoding)),
            blend: pair.blend,
            within: hold(within),
          }
        : null,
    colours,
    drifts,
    /** UTC ms, or null for a scene without a time */
    from,
    span,
    hour: clock.hour,
    /** UTC ms, or null for a scene without a time */
    time: from === null ? null : from + clock.hour * HOUR_MS,
    playing,
    setPlaying: (playing: boolean) =>
      setClock((clock) => ({ ...clock, playing })),
    setHour: (hour: number) =>
      setClock((clock) => ({ ...clock, hour, playing: false })),
  }
}

/** The frames of a scene's hours, fetched in the order they play */
function useFrames(
  manifest: ForecastManifest | undefined,
  field: { variable: string; level: string } | null,
  hours: number[] | null,
  from: number,
  span: number
) {
  const variable = field?.variable
  const level = field?.level
  const [arrived, setArrived] = useState(0)
  const steps = useMemo(() => {
    if (!hours) return []
    const first = bracket(hours, from).step
    const last = bracket(hours, from + span).next
    return Array.from({ length: last - first + 1 }, (_, i) => first + i)
  }, [hours, from, span])

  useEffect(() => {
    if (!manifest || !variable || !level) return
    let cancelled = false
    let next = 0
    const worker = async () => {
      while (!cancelled && next < steps.length) {
        const step = steps[next++]
        await loadFrame(manifest, {
          region: "full",
          variable,
          level,
          step,
        }).catch(() => undefined)
        if (!cancelled) setArrived((count) => count + 1)
      }
    }
    for (let i = 0; i < CONCURRENCY; i++) void worker()
    return () => {
      cancelled = true
    }
  }, [manifest, variable, level, steps])

  return useMemo(() => {
    // Read again whenever one arrives
    void arrived
    const peek = (step: number) => {
      if (!manifest || !variable || !level) return null
      const frame = peekFrame(manifest, {
        region: "full",
        variable,
        level,
        step,
      })
      return frame instanceof Uint8Array ? frame : null
    }
    const bytes = steps
      .map(peek)
      .filter((frame): frame is Uint8Array => frame !== null)
    const at = (hour: number) => {
      if (!hours) return null
      const { step, next, blend } = bracket(hours, hour)
      const [now, then] = [peek(step), peek(next)]
      return now && then ? { now, next: then, blend } : null
    }
    return {
      bytes,
      isWhole: steps.length > 0 && bytes.length === steps.length,
      at,
      has: (hour: number) => at(hour) !== null,
    }
  }, [manifest, variable, level, steps, hours, arrived])
}
