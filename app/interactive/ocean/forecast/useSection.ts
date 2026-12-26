"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import useSWR from "swr"

import { whenIdle } from "@/lib/idle"
import {
  layOutSection,
  sampleSection,
  sectionRange,
  type DrawnSection,
  type LinePoint,
} from "@/lib/ocean/draw-section"
import {
  bracket,
  fetchForecastDepth,
  loadFrame,
  peekFrame,
  type ForecastManifest,
  type FrameKey,
} from "@/lib/ocean/forecast"
import type { OceanGrid } from "@/lib/ocean/grid"

/** Frames fetched side by side */
const CONCURRENCY = 6

/**
 * The frames of one time step of a section, by its levels. A surface that is
 * hourly has its own steps: the one of the same hour is taken.
 */
export function stepFrames(
  manifest: ForecastManifest,
  region: string,
  variable: string,
  levels: string[],
  step: number
): FrameKey[] {
  const { sections, series } = manifest.regions[region]
  const hour = sections.hours[step]
  return levels.map((level) => {
    const hours = series[variable]?.[level]?.hours ?? sections.hours
    const { step: at } = bracket(hours, hour)
    return { region, variable, level, step: at }
  })
}

/** Sampled steps, kept for as long as their section */
const sampled = new WeakMap<DrawnSection, Map<string, Float32Array>>()

function sampledStep(
  manifest: ForecastManifest,
  section: DrawnSection,
  region: string,
  variable: string,
  step: number
): Float32Array | null {
  let ofSection = sampled.get(section)
  if (!ofSection) sampled.set(section, (ofSection = new Map()))
  const id = `${manifest.date}/${variable}/${step}`
  const have = ofSection.get(id)
  if (have) return have
  const frames: Uint8Array[] = []
  for (const key of stepFrames(
    manifest,
    region,
    variable,
    section.levels,
    step
  )) {
    const frame = peekFrame(manifest, key)
    if (!(frame instanceof Uint8Array)) return null
    frames.push(frame)
  }
  const values = sampleSection(
    section,
    frames,
    manifest.variables[variable].encoding
  )
  ofSection.set(id, values)
  return values
}

/**
 * The cross-section along a line of the forecast map, at every step of the
 * forecast: the hour on the map is fetched first, then the ones after it.
 */
export function useSection({
  manifest,
  region,
  grid,
  variable,
  points,
  fromHour,
}: {
  /** Nothing is fetched without it: leave it out while no line is drawn */
  manifest: ForecastManifest | undefined
  region: string
  grid: OceanGrid | undefined
  variable: string
  points: LinePoint[]
  fromHour: number
}) {
  const isWanted = points.length > 1
  const { data: depth, error: depthError } = useSWR(
    manifest && isWanted ? ["forecast-depth", manifest.date, region] : null,
    () => fetchForecastDepth(manifest!, region)
  )
  const about = manifest?.regions[region]?.sections
  const lineKey = JSON.stringify(points)
  const section = useMemo(
    () =>
      grid && depth && about
        ? layOutSection(grid, depth, about.levels, points)
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the points themselves, not their list
    [grid, depth, about, lineKey]
  )

  const fromRef = useRef(fromHour)
  useEffect(() => {
    fromRef.current = fromHour
  }, [fromHour])
  // Counts the steps that have come in, to read them again
  const [arrived, setArrived] = useState(0)
  const [failedFor, setFailedFor] = useState<string | null>(null)
  const levelKey = section?.levels.join()
  const wanted = `${manifest?.date}/${region}/${variable}/${levelKey}`
  useEffect(() => {
    if (!manifest || !levelKey || !about) return
    let cancelled = false
    const levels = levelKey.split(",")
    const first = bracket(about.hours, fromRef.current).step
    const steps = about.hours.map((_, i) => (first + i) % about.hours.length)
    const queue = steps.flatMap((step) =>
      stepFrames(manifest, region, variable, levels, step)
    )
    let next = 0
    let done = 0
    const worker = async () => {
      while (!cancelled && next < queue.length) {
        try {
          await loadFrame(manifest, queue[next++])
        } catch {
          if (!cancelled) setFailedFor(wanted)
        }
        done++
        if (!cancelled && (done % levels.length === 0 || done === queue.length))
          setArrived((n) => n + 1)
      }
    }
    void Promise.all(Array.from({ length: CONCURRENCY }, worker))
    return () => {
      cancelled = true
    }
  }, [manifest, about, region, variable, levelKey, wanted])

  const steps = useMemo(
    () =>
      manifest && section && about
        ? about.hours.map((_, step) =>
            sampledStep(manifest, section, region, variable, step)
          )
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `arrived`: read again as frames come in
    [manifest, section, about, region, variable, arrived]
  )
  const at = (hour: number) => {
    if (!about || !steps.length) return null
    const { step, next, blend } = bracket(about.hours, hour)
    const [values, valuesNext] = [steps[step], steps[next]]
    return values && valuesNext ? { values, valuesNext, blend } : null
  }

  // The colours: of the first step that is there, then of all of them
  const have = steps.filter((s) => s !== null)
  const part = have.length === 0 ? 0 : have.length < steps.length ? 1 : 2
  const [range, setRange] = useState<{
    of: string
    range: [number, number] | null
  } | null>(null)
  const rangeKey = `${region}/${variable}`
  useEffect(() => {
    if (!section || part === 0) return
    return whenIdle(() =>
      setRange({ of: rangeKey, range: sectionRange(section, have) })
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps -- counted when the first step is in, and all
  }, [section, part, rangeKey])

  return {
    section,
    /** The steps before and after an hour; null while they load */
    at,
    range: range?.of === rangeKey ? range.range : null,
    failed: !!depthError || failedFor === wanted,
    /** The line is there and the sea floor is known, and it has no water */
    isDry: isWanted && !!depth && !!grid && !section,
  }
}
