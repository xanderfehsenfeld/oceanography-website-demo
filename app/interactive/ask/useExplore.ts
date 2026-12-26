"use client"

import { useEffect, useMemo, useState } from "react"
import useSWR from "swr"

import {
  PROJECTION_ZOOM,
  projectToLayer,
} from "@/app/interactive/drifters/_pathways/trailIndex"
import { reachableByWater } from "@/app/interactive/drifters/_pathways/waterReach"
import { loadLandMask, type LandMask } from "@/app/interactive/landMask"
import { useReducedMotion } from "@/app/interactive/ocean/_shared/useReducedMotion"

import { driftAt, type Drift, type DriftHours } from "./useScene"

/** As the Drifter Pathways page has them (pathways-map.tsx) */
const MAX_DRIFTS = 200
const MIN_DRIFTS = 5
/** Where fewer than that start in the ring or pass through it, the nearest are
 * taken from this many times as far at most: elsewhere there are none to speak
 * of */
const FURTHER = 3
const METERS_PER_DEGREE = 111_195
/** Hours of drift drawn in a second */
const HOURS_PER_S = 12
/** Looked at this often to see whether a drifter passes through the ring */
const LOOKS_PER_HOUR = 5
/** A long gap between animation frames must not skip hours */
const MAX_FRAME_MS = 100

/** Where the pointer looks for drifters */
export interface Spot {
  lat: number
  lng: number
  radiusMeters: number
  /** The name of the water there */
  water: string
}

/**
 * The drifters that start near a spot, nearest first: those in the ring
 * joined to it by water, not across a peninsula. Where there are few, also
 * those that come through the ring later, from there on: they are all released
 * at once, and not everywhere. Failing those too, the nearest few.
 */
export function driftsNear(
  within: DriftHours,
  { lat, lng, radiusMeters }: Spot,
  mask: LandMask | null
): Drift[] {
  const { x, y } = projectToLayer(lat, lng)
  // The land mask's cells, which are the projection's units
  const metersPerUnit =
    (40075016.686 * Math.cos((lat * Math.PI) / 180)) /
    (256 * 2 ** PROJECTION_ZOOM)
  const radius = radiusMeters / metersPerUnit
  const { set, first, last } = within
  const near = set.lon
    .map((lon, id) => {
      const at = projectToLayer(set.lat[id][first], lon[first])
      return { id, ...at, distance: Math.hypot(at.x - x, at.y - y) }
    })
    .filter(({ distance }) => distance <= radius * FURTHER)
    .sort((a, b) => a.distance - b.distance)
  /** Those joined to the spot by water within the furthest of them */
  const joinedOf = <T extends { id: number; x: number; y: number }>(
    some: T[],
    reach: number
  ) => {
    const joined =
      mask && some.length ? reachableByWater(mask, x, y, reach, some) : null
    return joined ? some.filter(({ id }) => joined.has(id)) : some
  }
  const found = joinedOf(near, near.at(-1)?.distance ?? 0)
  const starting = found.filter(({ distance }) => distance <= radius)
  const waysOf = (some: { id: number; since?: number }[]) =>
    some.flatMap(
      ({ id, since = first }) => driftAt({ ...within, first: since }, id) ?? []
    )
  if (starting.length >= MIN_DRIFTS)
    return waysOf(starting.slice(0, MAX_DRIFTS))

  const started = new Set(starting.map(({ id }) => id))
  const step = Math.max(1, Math.round((set.perHour ?? 1) / LOOKS_PER_HOUR))
  // A rectangle round the ring first: most are never near it
  const dLat = radiusMeters / METERS_PER_DEGREE
  const dLng = dLat / Math.cos((lat * Math.PI) / 180)
  const passing = set.lon.flatMap((lon, id) => {
    if (started.has(id)) return []
    for (let i = first + step; i <= last; i += step) {
      // Not a number once it has stranded: then neither is true
      const isNear =
        Math.abs(lon[i] - lng) <= dLng && Math.abs(set.lat[id][i] - lat) <= dLat
      if (!isNear) continue
      const at = projectToLayer(set.lat[id][i], lon[i])
      if (Math.hypot(at.x - x, at.y - y) <= radius)
        return { id, ...at, since: i }
    }
    return []
  })
  const through = joinedOf(passing, radius).sort((a, b) => a.since - b.since)
  const there = [...starting, ...through].slice(0, MAX_DRIFTS)
  const taken = new Set(there.map(({ id }) => id))
  return waysOf([
    ...there,
    ...found
      .filter(({ id }) => !taken.has(id))
      .slice(0, Math.max(0, MIN_DRIFTS - there.length)),
  ])
}

/** When the first of some is on its way */
const startOf = (drifts: Drift[]) =>
  drifts.length ? Math.min(...drifts.map(({ hours }) => hours[0])) : 0

/**
 * While drifters are on the map: the paths of those near the pointer, drawn
 * from their start each time it moves on. Null while it is not over any.
 */
export function useExplore(
  /** The drifters of the scene's hours; null for other scenes */
  within: DriftHours | null,
  span: number
) {
  const reducedMotion = useReducedMotion()
  // With the drifters it was made for: another scene starts without one
  const [spot, setSpot] = useState<{ at: Spot; of: DriftHours } | null>(null)
  const mask = useSWR(within ? "land-mask" : null, loadLandMask, {
    revalidateOnFocus: false,
  })
  const at = within && spot?.of === within ? spot.at : null
  const near = useMemo(
    () => (within && at ? driftsNear(within, at, mask.data ?? null) : []),
    [within, at, mask.data]
  )

  const [clock, setClock] = useState({ near, hour: startOf(near) })
  if (clock.near !== near) setClock({ near, hour: startOf(near) })
  const isDrawing = near.length > 0 && !reducedMotion && clock.hour < span
  useEffect(() => {
    if (!isDrawing) return
    let before: number | null = null
    let raf = requestAnimationFrame(function tick(now) {
      const elapsed = Math.min(MAX_FRAME_MS, now - (before ?? now))
      before = now
      setClock((clock) => ({
        ...clock,
        hour: Math.min(span, clock.hour + (elapsed / 1000) * HOURS_PER_S),
      }))
      raf = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(raf)
  }, [isDrawing, span, near])

  return {
    found:
      at && near.length
        ? {
            water: at.water,
            drifts: near,
            hour: reducedMotion ? span : clock.hour,
          }
        : null,
    /** Null when the pointer has left the map */
    look: (at: Spot | null) => setSpot(at && within && { at, of: within }),
    canLook: within !== null,
  }
}
