"use client"

import { useSyncExternalStore } from "react"

import type { UnitSystem } from "@/lib/units"

/** localStorage key of the reader's units: kept from one visit to the next */
export const UNITS_STORAGE_KEY = "units"

/** The choice, when localStorage cannot hold it */
let unstored: UnitSystem | null = null
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  // Told of a change made in another tab
  window.addEventListener("storage", listener)
  return () => {
    listeners.delete(listener)
    window.removeEventListener("storage", listener)
  }
}

function read(): UnitSystem {
  if (unstored) return unstored
  try {
    return localStorage.getItem(UNITS_STORAGE_KEY) === "imperial"
      ? "imperial"
      : "metric"
  } catch {
    // storage unavailable (private mode, sandboxed frame)
    return "metric"
  }
}

export function setUnitSystem(system: UnitSystem) {
  try {
    localStorage.setItem(UNITS_STORAGE_KEY, system)
    unstored = null
  } catch {
    unstored = system
  }
  listeners.forEach((listener) => listener())
}

/** The units the reader wants numbers in: metric until they say otherwise */
export const useUnitSystem = (): UnitSystem =>
  // the server cannot know the choice, and renders the default
  useSyncExternalStore(subscribe, read, () => "metric")
