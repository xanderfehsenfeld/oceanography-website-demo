"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import useSWR from "swr"

import {
  makeColorScale,
  sequential,
  type ColorScale,
} from "@/lib/ocean/colormap"
import type { LinePoint } from "@/lib/ocean/draw-section"
import { decodeTable } from "@/lib/ocean/encoding"
import {
  bracket,
  decodeFrame,
  fetchForecastGrid,
  fetchLatestForecast,
  loadFrame,
  peekFrame,
  type ForecastManifest,
} from "@/lib/ocean/forecast"
import { cellIndex, nearestDataCell, type OceanGrid } from "@/lib/ocean/grid"
import { hold } from "@/lib/ocean/held"
import { regionAt } from "@/lib/places/regions"
import type { SectionHover } from "@/components/charts/section-plot"
import type { DrifterSet } from "@/components/forecast-movie/drifters"
import type { DrifterSetId } from "@/components/forecast-movie/movies"
import type { MapBounds } from "@/components/map/map-scale"
import { FRAMES_PER_STEP } from "@/app/interactive/interpolate"
import { useReducedMotion } from "@/app/interactive/ocean/_shared/useReducedMotion"
import { playRange } from "@/app/interactive/ocean/forecast/auto-range"
import { useSection } from "@/app/interactive/ocean/forecast/useSection"
import {
  defaultRange,
  sectionColourRange,
  variableById,
} from "@/app/interactive/ocean/forecast/variables"

import { gridCellsIn } from "./gridCells"
import { reachKm, weightsRound } from "./reach"
import {
  boundsOf,
  boundsRound,
  circleRound,
  grow,
  WHOLE_REGION,
  type Circle,
  type Scene,
} from "./scenes"
import { fetchSeaFloor } from "./seaFloor"
import {
  loadSmoothDrifters,
  smoothPaths,
  type SmoothSet,
} from "./smoothDrifters"
import type { OceanWaters } from "./waters"

/** How much of the water round a single sample is seen, km */
const SAMPLE_KM = 1.6
const HOUR_MS = 3_600_000
/** However long a scene's hours are, they play in about this long… */
const PLAY_MS = 4500
/** …but no more hours a second than this, or a tide is a flicker */
const MAX_HOURS_PER_S = 10
/** Deeper than any of the inland waters */
const ABYSS_M = 800
/** Cells from the middle of a small water to the nearest that has a tide */
const TIDE_CELLS = 4
/** How long the end is held before it starts again */
const HOLD_MS = 1500
/** A long gap between animation frames (a hidden tab) must not skip hours */
const MAX_FRAME_MS = 100
/** Frames fetched side by side */
const CONCURRENCY = 6
/**
 * The raised sea stands on this much of the forecast's range below zero, as on
 * the forecast's page: the range leaves out its lowest hundredth
 */
const LOWEST_WATER = 1.3
/** So many drifters may be anywhere: the camera leaves the furthest out */
const LEFT_OUT = 0.05

/** No line: always the same list */
const NO_LINE: LinePoint[] = []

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
      : [
            "drifters",
            "arriving",
            "drifter",
            "samples",
            "sample",
            "place",
            "depth",
            "grid",
            "section",
          ].includes(layer)
        ? null
        : { variable: layer, level }

/**
 * For what lies below the surface: the depth of the level sheet it is on, m,
 * or Infinity on the sea floor itself. Null at the surface.
 */
export const depthOf = (scene: Scene): number | null => {
  if (scene.layer === "depth") return Infinity
  const level = fieldOf(scene)?.level ?? "surface"
  return level === "surface" ? null : level === "bottom" ? Infinity : +level
}

/**
 * Which of the two forecasts of drifters reaches a place: the coast's go up
 * the shelf, Puget Sound's only out into the Strait of Juan de Fuca. As in
 * _on_coast (world/ask/tools.py)
 */
export const drifterSetAt = ({ lat, lng }: Circle): DrifterSetId =>
  lat < 48 && lng < -123.5 ? "wgh0" : "PS"

/** The part of a forecast's drifters that is in a scene's hours */
export interface DriftHours {
  set: DrifterSet & Partial<SmoothSet>
  /** Of `set.times` */
  first: number
  last: number
  /** UTC ms: the scene's hour 0 */
  from: number
}

export function hoursOf(
  set: DriftHours["set"],
  from: number,
  to: number
): DriftHours {
  const after = set.times.findIndex((time) => time >= to)
  return {
    set,
    first: Math.max(
      0,
      set.times.findLastIndex((time) => time <= from)
    ),
    last: after < 0 ? set.times.length - 1 : after,
    from,
  }
}

/** One drifter's way through those hours, or null if it is not there */
export function driftAt(
  { set, first, last, from }: DriftHours,
  drifter: number
): Drift | null {
  const [lon, lat] = [set.lon[drifter], set.lat[drifter]]
  const path: [number, number][] = []
  const hours: number[] = []
  for (let i = first; i <= last; i++) {
    if (!Number.isFinite(lon[i]) || !Number.isFinite(lat[i])) break
    path.push([lon[i], lat[i]])
    hours.push((set.times[i] - from) / HOUR_MS)
  }
  return path.length < 2 ? null : { path, hours }
}

/**
 * The drifters that are in some waters at a time and their way from then on
 * or, `arriving`, those that come into them later. Where none are in them at
 * first it is those that come, from where they come in. With `into`, only those
 * that are in it at the end.
 */
export function driftsOf(
  within: DriftHours,
  { layer, waters: ids, into }: Pick<Scene, "layer" | "waters" | "into">,
  waters: OceanWaters
): Drift[] {
  const { set, first, last } = within
  const wanted = new Set(ids)
  const wantedAtLast = new Set(into?.waters)
  const isIn = (drifter: number, i: number, wanted: ReadonlySet<string>) => {
    if (!wanted.size) return true
    const region = regionAt(
      waters.grid,
      set.lon[drifter][i],
      set.lat[drifter][i]
    )
    return region !== null && wanted.has(region.id)
  }
  // Once an hour is enough to see where one goes
  const step = set.perHour ?? 1
  /** When one comes in that is not there at first; 0 if it never does */
  const comesIn = (drifter: number) => {
    for (let i = first + step; i <= last; i += step)
      if (isIn(drifter, i, wanted)) return i
    return 0
  }
  const those = (wayOf: (drifter: number) => Drift | false | null) =>
    set.lon.flatMap((_, drifter) => wayOf(drifter) || [])
  if (layer === "arriving")
    return those(
      (drifter) =>
        !isIn(drifter, first, wanted) &&
        comesIn(drifter) > 0 &&
        driftAt(within, drifter)
    )
  const there = those(
    (drifter) =>
      isIn(drifter, first, wanted) &&
      (!into || isIn(drifter, last, wantedAtLast)) &&
      driftAt(within, drifter)
  )
  if (into) return there
  if (there.length) return there
  return those((drifter) => {
    const since = comesIn(drifter)
    return since > 0 && driftAt({ ...within, first: since }, drifter)
  })
}

/** Where a drifter is at an hour of its scene */
export function placeAt({ path, hours }: Drift, hour: number) {
  const { step, next, blend } = bracket(hours, hour)
  return path[step].map((x, k) => x + (path[next][k] - x) * blend) as [
    number,
    number,
  ]
}

/** The sea's depth in colours, dark where it is deep, fitted to what is seen */
function depthScale(
  { lat, lon, rows, cols }: OceanGrid,
  depths: Float32Array,
  bounds: MapBounds | null
) {
  let most = 0
  for (let r = 0; r < rows; r++) {
    if (bounds && (lat[r] < bounds.south || lat[r] > bounds.north)) continue
    for (let c = 0; c < cols; c++) {
      if (bounds && (lon[c] < bounds.west || lon[c] > bounds.east)) continue
      // Never of land, which is NaN
      if (depths[r * cols + c] > most) most = depths[r * cols + c]
    }
  }
  return makeColorScale(
    sequential("tealblues"),
    [0, most || 1],
    // The shelf would be all one colour beside the deep ocean
    most > ABYSS_M ? "log1p" : "linear"
  )
}

/** The place in some waters that is nearest to their middle */
function middleOf(
  ids: readonly string[],
  { west, south, east, north }: MapBounds,
  waters: OceanWaters,
  { lat, lon }: Pick<OceanGrid, "lat" | "lon">
) {
  const wanted = new Set(ids)
  const middle = { lat: (south + north) / 2, lng: (west + east) / 2 }
  let best = middle
  let least = Infinity
  for (const y of lat) {
    if (y < south || y > north) continue
    for (const x of lon) {
      if (x < west || x > east) continue
      const far = Math.hypot(y - middle.lat, (x - middle.lng) * 0.67)
      if (far >= least) continue
      const region = regionAt(waters.grid, x, y)
      if (!region || !wanted.has(region.id)) continue
      least = far
      best = { lat: y, lng: x }
    }
  }
  return best
}

interface Clock {
  /** Of the scene it is for */
  key: string
  hour: number
  playing: boolean
}

/** Everything a scene needs, and its clock */
export function useScene(
  scene: Scene | null,
  waters: OceanWaters | null,
  /** Shown only while it is pointed at: the one before it comes back */
  isPointedAt = false
) {
  const reducedMotion = useReducedMotion()
  const field = scene && fieldOf(scene)
  const isDrift =
    scene !== null && ["drifters", "arriving", "drifter"].includes(scene.layer)

  const waterBounds = useMemo(
    () => (scene && waters ? boundsOf(waters, scene.waters) : null),
    [scene, waters]
  )

  const circle = useMemo(
    () => (waterBounds ? circleRound(waterBounds) : null),
    [waterBounds]
  )
  // Fetched for any scene, such as that of the water a question names: it
  // takes a second or two to keep their paths off the land, and by the time
  // an answer wants them they are here
  const setId = scene ? (circle ? drifterSetAt(circle) : "PS") : null
  const drifters = useSWR(
    setId ? ["ask-drifters", setId] : null,
    () => loadSmoothDrifters(setId!),
    ONCE
  )

  // ── its hours ─────────────────────────────────────────────────────────────
  // Those of the answer, until the reader makes them more or fewer
  const [clip, setClip] = useState<{
    of: string
    from: number
    to: number
  } | null>(null)
  const chosen = scene && clip?.of === scene.key ? clip : null
  const asked = chosen?.from ?? (scene?.from ? Date.parse(scene.from) : null)
  const to = chosen?.to ?? (scene?.to ? Date.parse(scene.to) : null)
  // The drifters here can be newer than those the answer knew: for some hours
  // a day, until they are archived. Before their first hour there are none
  const released = isDrift && !scene.paths ? drifters.data?.times[0] : undefined
  const from =
    released && asked !== null && to !== null && to > released
      ? Math.max(asked, released)
      : asked
  const span = from !== null && to !== null ? (to - from) / HOUR_MS : 0

  // ── a map of the forecast ─────────────────────────────────────────────────
  const isSection = scene?.layer === "section"
  const manifest = useSWR(
    field || isSection ? "ask-forecast" : null,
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
  // ── a cross-section of it ─────────────────────────────────────────────────
  // The answer's line, until the reader moves it
  const [moved, setMoved] = useState<{ of: string; line: LinePoint[] } | null>(
    null
  )
  const [sectionHover, setSectionHover] = useState<SectionHover | null>(null)
  const line = !isSection
    ? NO_LINE
    : moved?.of === scene.key
      ? moved.line
      : (scene.line ?? NO_LINE)
  const cut = useSection({
    manifest: isSection ? manifest.data : undefined,
    region: "full",
    grid: grid.data,
    variable: scene?.variable ?? "salt",
    points: line,
    fromHour: offset,
  })
  const cutVariable = isSection ? (scene.variable ?? "salt") : null
  const cutRange = cut.range
  const variable = field?.variable ?? null
  // Its colour is one all over, and its heights are as over the whole region:
  // how high it is here beside elsewhere
  const isTide = scene?.layer === "tide"
  const isDepth = scene?.layer === "depth"
  // Its lines end where the model's sea does
  const isGrid = scene?.layer === "grid"
  /** Of the sheet or floor that the map is drawn on */
  const depth = scene && depthOf(scene)
  const seaFloor = useSWR(
    depth !== null || isGrid ? "ask-sea-floor" : null,
    fetchSeaFloor,
    ONCE
  )
  const gridCells = useMemo(
    () =>
      isGrid && scene && seaFloor.data && waters
        ? gridCellsIn(seaFloor.data, waters, scene.waters)
        : null,
    [isGrid, scene, seaFloor.data, waters]
  )
  // Fitted to the water shown, so that differences within it can be seen
  const encoded = field && manifest.data?.variables[field.variable].encoding
  const whole = useMemo(
    () =>
      frames.isWhole && encoded && grid.data && circle && !isTide
        ? playRange(frames.bytes, encoded, grid.data, boundsRound(circle))
        : null,
    [frames, encoded, grid.data, circle, isTide]
  )
  // While more hours of the same scene are fetched the colours stay as they are
  const [fitted, setFitted] = useState({ key: "", range: whole })
  if (whole && scene && (fitted.key !== scene.key || fitted.range !== whole))
    setFitted({ key: scene.key, range: whole })
  const here = whole ?? (fitted.key === scene?.key ? fitted.range : null)
  const colours = useMemo((): ColorScale | null => {
    if (isDepth) {
      if (!seaFloor.data) return null
      const { grid, depths } = seaFloor.data
      return depthScale(grid, depths.array, circle && boundsRound(circle))
    }
    if (cutVariable) {
      const v = variableById(cutVariable)
      const known =
        manifest.data?.regions.full?.series[cutVariable]?.surface?.range
      return makeColorScale(
        v.ramp(),
        sectionColourRange(v, cutRange, known),
        v.transform
      )
    }
    if (!field || !manifest.data || !series) return null
    const v = variableById(field.variable)
    return makeColorScale(
      v.ramp(),
      here ?? defaultRange(v, series.range),
      v.transform
    )
    // `field` is made anew at every render: `variable` stands for it
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    variable,
    isDepth,
    seaFloor.data,
    manifest.data,
    series,
    here,
    circle,
    cutVariable,
    cutRange,
  ])

  // Only the waters it is about and what is next to them: the rest would draw
  // the eye away
  const [sample] = frames.bytes
  const within = useMemo(() => {
    if (!scene || !circle || !waters) return null
    let field: { grid: OceanGrid; values: Float32Array }
    if (isDepth && seaFloor.data)
      field = { grid: seaFloor.data.grid, values: seaFloor.data.depths.array }
    else if (variable && grid.data && manifest.data && sample) {
      const { encoding } = manifest.data.variables[variable]
      field = { grid: grid.data, values: decodeFrame(sample, encoding) }
    } else return null
    return weightsRound(
      field.grid,
      field.values,
      waters,
      scene.waters,
      circle,
      reachKm(scene, circle)
    )
  }, [
    variable,
    isDepth,
    seaFloor.data,
    scene,
    circle,
    waters,
    grid.data,
    manifest.data,
    sample,
  ])

  /** Where on the raised sea to name the water that is asked about */
  const spot = useMemo(
    () =>
      isTide && scene?.waters.length && waterBounds && waters && grid.data
        ? middleOf(scene.waters, waterBounds, waters, grid.data)
        : null,
    [isTide, scene, waterBounds, waters, grid.data]
  )

  // An answer comes with the tide at its water. A water picked on the map
  // instead has it from the frames that play, at its middle
  const { data: cells } = grid
  const tide = useMemo((): Scene["tide"] => {
    if (!isTide || !scene || scene.tide) return scene?.tide
    if (!spot || !frames.isWhole || !encoded || !cells || !manifest.data)
      return undefined
    const metres = decodeTable(encoded)
    const { bytes, hours } = frames
    const cell = nearestDataCell(
      cells,
      spot.lat,
      spot.lng,
      (cell) => !Number.isNaN(metres[bytes[0][cellIndex(cells, cell)]]),
      TIDE_CELLS
    )
    if (!cell) return undefined
    const levels = Array.from(
      { length: hours.at(-1)! - hours[0] + 1 },
      (): number | null => null
    )
    hours.forEach((hour, i) => {
      levels[hour - hours[0]] = metres[bytes[i][cellIndex(cells, cell)]]
    })
    return {
      where: scene.water,
      start: new Date(
        Date.parse(manifest.data.start) + hours[0] * HOUR_MS
      ).toISOString(),
      metres: levels,
    }
  }, [isTide, scene, spot, frames, encoded, cells, manifest.data])

  // ── drifters ──────────────────────────────────────────────────────────────
  const single = useSWR(
    scene?.paths ? ["ask-paths", scene.key] : null,
    () => smoothPaths(scene!.paths!, scene!.hours ?? []),
    ONCE
  )
  /** To look through all of them with the pointer too */
  const driftHours = useMemo(
    () =>
      isDrift && drifters.data && from !== null && to !== null
        ? hoursOf(drifters.data, from, to)
        : null,
    [isDrift, drifters.data, from, to]
  )
  const found = useMemo(
    () =>
      scene && !scene.paths && driftHours && waters
        ? driftsOf(driftHours, scene, waters)
        : null,
    [scene, driftHours, waters]
  )
  const drifts = scene?.paths ? (single.data ?? null) : found

  // ── the clock ─────────────────────────────────────────────────────────────
  const [clock, setClock] = useState<Clock & { left: Clock | null }>({
    key: "",
    hour: 0,
    playing: false,
    // That of the scene picked, while another is pointed at
    left: null,
  })
  const key = scene?.key ?? ""
  if (clock.key !== key || (clock.left && !isPointedAt)) {
    const { left, ...now } = clock
    const fresh = {
      key,
      // Where nothing moves by itself it is what it is like now
      hour:
        reducedMotion && from !== null
          ? Math.min(span, Math.max(0, (Date.now() - from) / HOUR_MS))
          : 0,
      playing: !reducedMotion && span > 0,
    }
    setClock({
      ...([now, left].find((clock) => clock?.key === key) ?? fresh),
      left: isPointedAt ? (left ?? now) : null,
    })
  }
  const isReady = (hour: number) =>
    isSection
      ? cut.at(offset + hour) !== null
      : field
        ? frames.has(offset + hour)
        : !isDrift || drifts !== null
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
  const error = (manifest.error ??
    grid.error ??
    (isDepth || isGrid ? seaFloor.error : undefined) ??
    (isSection && cut.failed && !cut.at(offset + clock.hour)
      ? "no data"
      : undefined) ??
    (field && ((manifest.data && !series) || frames.isGone)
      ? "no data"
      : undefined) ??
    (scene?.paths
      ? single.error
      : isDrift
        ? drifters.error
        : undefined)) as unknown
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
    // The answer's line, wherever the reader has moved it
    if (scene?.layer === "section" && scene.line) {
      const all = {
        west: Infinity,
        south: Infinity,
        east: -Infinity,
        north: -Infinity,
      }
      for (const [lat, lng] of scene.line) grow(all, lng, lat)
      return circleRound(all)
    }
    // A single sample from close by, to tell its bottles from each other
    if (scene?.layer === "sample" && scene.points?.length) {
      const [[lat, lng]] = scene.points
      return { lat, lng, km: SAMPLE_KM }
    }
    if (scene && !scene.waters.length) return WHOLE_REGION
    if (!waterBounds) return null
    // The drifters' whole way, once it is known
    if (isDrift && !drifts && !error) return null
    if (!drifts?.length) return circleRound(waterBounds)
    // Those that end up in one place are looked at by themselves, all the way
    // there
    const all = scene?.into
      ? {
          west: Infinity,
          south: Infinity,
          east: -Infinity,
          north: -Infinity,
        }
      : { ...waterBounds }
    const points = drifts.flatMap(({ path }) =>
      path.filter((_, i) => i % FRAMES_PER_STEP === 0)
    )
    const inner = (values: number[]) => {
      values.sort((a, b) => a - b)
      const out = drifts.length > 20 && !scene?.into ? LEFT_OUT : 0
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
  const heldWithin = hold(within)
  const slice = isSection ? cut.at(offset + clock.hour) : null
  return {
    /** Null until it is known */
    area,
    isWaiting: Boolean(
      scene &&
      !error &&
      ((field && !(pair && grid.data)) ||
        (isSection && !slice && !cut.isDry) ||
        (isDepth && !seaFloor.data) ||
        (isGrid && !gridCells) ||
        (isDrift && !drifts))
    ),
    error,
    map:
      isDepth && seaFloor.data && colours
        ? {
            grid: seaFloor.data.grid,
            scale: colours,
            values: seaFloor.data.depths,
            valuesNext: seaFloor.data.depths,
            blend: 0,
            within: heldWithin,
          }
        : pair && grid.data && encoded && colours
          ? {
              grid: grid.data as OceanGrid,
              scale: colours,
              // Held: the arrays are large, and React's dev build looks through
              // whatever a component is given (held.ts)
              values: hold(decodeFrame(pair.now, encoded)),
              valuesNext: hold(decodeFrame(pair.next, encoded)),
              blend: pair.blend,
              within: heldWithin,
            }
          : null,
    /** For the height of the sea: what is drawn at the map's own level */
    heights:
      isTide && colours
        ? {
            base:
              defaultRange(variableById("zeta"), series?.range)[0] *
              LOWEST_WATER,
            color: variableById("zeta").raised!,
          }
        : null,
    /** The water from the side, along a line that can be moved */
    section: isSection
      ? {
          points: line,
          onPoints: (line: LinePoint[]) => setMoved({ of: scene.key, line }),
          drawn: hold(cut.section),
          slice,
          failed: cut.failed,
          isDry: cut.isDry,
          hover: sectionHover,
          onHover: setSectionHover,
        }
      : null,
    spot,
    tide,
    depth,
    seaFloor: seaFloor.data ?? null,
    gridCells,
    colours,
    drifts,
    driftHours,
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
    /** Play other hours of the forecast, UTC ms: on from the time shown, or
     * from the nearest to it that is still played */
    setHours: (first: number, last: number) => {
      if (!scene || from === null) return
      setClip({ of: scene.key, from: first, to: last })
      setClock((clock) => ({
        ...clock,
        hour:
          Math.min(last, Math.max(first, from + clock.hour * HOUR_MS)) /
            HOUR_MS -
          first / HOUR_MS,
      }))
    },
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
        const key = { region: "full", variable, level, step }
        await loadFrame(manifest, key)
          .catch(() => loadFrame(manifest, key))
          .catch(() => undefined)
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
    const look = (step: number) =>
      manifest && variable && level
        ? peekFrame(manifest, { region: "full", variable, level, step })
        : null
    const peek = (step: number) => {
      const frame = look(step)
      return frame instanceof Uint8Array ? frame : null
    }
    // Over an hour that cannot be had it goes from the one before to the next
    const kept = steps.filter((step) => look(step) !== "error")
    const keptHours = hours ? kept.map((step) => hours[step]) : []
    const bytes = kept
      .map(peek)
      .filter((frame): frame is Uint8Array => frame !== null)
    const at = (hour: number) => {
      if (!kept.length) return null
      const { step, next, blend } = bracket(keptHours, hour)
      const [now, then] = [peek(kept[step]), peek(kept[next])]
      return now && then ? { now, next: then, blend } : null
    }
    return {
      bytes,
      /** Those that can be had, from the start of the forecast */
      hours: keptHours,
      isWhole: kept.length > 0 && bytes.length === kept.length,
      /** None of them can be had */
      isGone: steps.length > 0 && !kept.length,
      at,
      has: (hour: number) => at(hour) !== null,
    }
  }, [manifest, variable, level, steps, hours, arrived])
}
