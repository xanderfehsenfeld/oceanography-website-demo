"use client"

import { useCallback, useState } from "react"

import { LAND_FILL_CELLS } from "@/lib/ocean/field-texture"
import { nearestDataCell, type Cell, type OceanGrid } from "@/lib/ocean/grid"

/** Three pins at most: the categorical palette's all-pairs-safe limit. */
export const MAX_PINS = 3

/** Categorical slots 1-3 (blue, orange, aqua), stepped per theme. */
export const PIN_COLORS = {
  light: ["#257de0", "#f47230", "#00b894"],
  dark: ["#338ced", "#e76624", "#00a888"],
}

/** CSS variables --pin-0..2 for charts, switching with the site's theme. */
export const PIN_COLOR_VARS =
  "[--pin-0:#257de0] [--pin-1:#f47230] [--pin-2:#00b894] " +
  "dark:[--pin-0:#338ced] dark:[--pin-1:#e76624] dark:[--pin-2:#00a888] " +
  "[--area-line:#666666] dark:[--area-line:#9c9c9c]"

export interface Pin extends Cell {
  id: number
  /** colour slot 0..2; stays with the pin while it exists */
  slot: number
  lat: number
  lng: number
}

let lastId = 0
const newId = () => {
  lastId += 1
  return lastId
}

/**
 * Points the user has pinned to compare. Pins snap to grid cells (the nearest
 * water cell, right at the coast); points on land are refused. A fourth pin replaces the oldest one.
 */
export function usePins(
  grid: OceanGrid | undefined,
  hasData: (cell: Cell) => boolean
) {
  const [pins, setPins] = useState<Pin[]>([])

  const add = useCallback(
    (lat: number, lng: number): Pin | null => {
      if (!grid) return null
      const cell = nearestDataCell(grid, lat, lng, hasData, LAND_FILL_CELLS)
      if (!cell) return null
      const pin = { ...cell, lat, lng, id: newId(), slot: 0 }
      setPins((prev) => {
        const kept = prev.length >= MAX_PINS ? prev.slice(1) : prev
        const used = new Set(kept.map((p) => p.slot))
        pin.slot = [0, 1, 2].find((s) => !used.has(s)) ?? 0
        return [...kept, pin]
      })
      return pin
    },
    [grid, hasData]
  )

  /** Returns false (and leaves the pin where it was) for points on land. */
  const move = useCallback(
    (id: number, lat: number, lng: number): boolean => {
      const cell =
        grid && nearestDataCell(grid, lat, lng, hasData, LAND_FILL_CELLS)
      if (!cell) return false
      setPins((prev) =>
        prev.map((p) => (p.id === id ? { ...p, ...cell, lat, lng } : p))
      )
      return true
    },
    [grid, hasData]
  )

  const remove = useCallback((id: number) => {
    setPins((prev) => prev.filter((p) => p.id !== id))
  }, [])

  return { pins, add, move, remove }
}
