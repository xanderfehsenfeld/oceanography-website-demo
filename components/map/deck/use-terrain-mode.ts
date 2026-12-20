import { useEffect, useSyncExternalStore } from "react"

import { BATHYMETRY_STORAGE_KEY } from "./bathymetry"
import { ELEVATION_SOURCE } from "./terrain"
import {
  getServerTerrainMode,
  getTerrainMode,
  loadTerrainMode,
  subscribeTerrainMode,
} from "./terrain-manifest"

/**
 * Which kind of terrain tile set is in use: `pending` until its manifest
 * has been looked for, then `v2` (with the manifest) or `legacy`.
 */
export function useTerrainMode() {
  useEffect(() => loadTerrainMode(ELEVATION_SOURCE.url), [])
  return useSyncExternalStore(
    subscribeTerrainMode,
    getTerrainMode,
    getServerTerrainMode
  )
}

// The reader's choice, when sessionStorage cannot hold it
let unstored: boolean | null = null
const choiceListeners = new Set<() => void>()
const subscribeChoice = (listener: () => void) => {
  choiceListeners.add(listener)
  return () => {
    choiceListeners.delete(listener)
  }
}
const readChoice = () => {
  if (unstored !== null) return unstored
  try {
    return sessionStorage.getItem(BATHYMETRY_STORAGE_KEY) !== "off"
  } catch {
    // storage unavailable (private mode, sandboxed frame)
    return true
  }
}
const toggleChoice = () => {
  const next = !readChoice()
  try {
    sessionStorage.setItem(BATHYMETRY_STORAGE_KEY, next ? "on" : "off")
  } catch {
    unstored = next
  }
  choiceListeners.forEach((listener) => listener())
}

/**
 * The reader's choice to see the sea floor (the default) or the plain sea,
 * kept for the browser session so that it holds from one map page to the
 * next. Returns the choice and a function that flips it.
 */
export function useSeaFloorChoice(): [boolean, () => void] {
  // the server cannot know the choice, and renders the default
  return [useSyncExternalStore(subscribeChoice, readChoice, () => true), toggleChoice]
}
