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
/** With fewer than that in the ring, the nearest are taken from this many
 * times as far at most: elsewhere there are no drifters to speak of */
const FURTHER = 3
/** Hours of drift drawn in a second */
const HOURS_PER_S = 12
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
 * joined to it by water, not across a peninsula, or the nearest few.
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
  const { set, first } = within
  const near = set.lon
    .map((lon, id) => {
      const at = projectToLayer(set.lat[id][first], lon[first])
      return { id, ...at, distance: Math.hypot(at.x - x, at.y - y) }
    })
    .filter(({ distance }) => distance <= radius * FURTHER)
    .sort((a, b) => a.distance - b.distance)
  if (!near.length) return []
  const joined =
    mask && reachableByWater(mask, x, y, near[near.length - 1].distance, near)
  const found = joined ? near.filter(({ id }) => joined.has(id)) : near
  const inRing = found.filter(({ distance }) => distance <= radius).length
  return found
    .slice(0, Math.min(MAX_DRIFTS, Math.max(MIN_DRIFTS, inRing)))
    .flatMap(({ id }) => driftAt(within, id) ?? [])
}

/**
 * While drifters are on the map: the paths of those near the pointer, drawn
 * from the start each time it moves on. Null while it is not over any.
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

  const [clock, setClock] = useState({ near, hour: 0 })
  if (clock.near !== near) setClock({ near, hour: 0 })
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
