import { useEffect, useSyncExternalStore } from "react"

import { BATHYMETRY_STORAGE_KEY } from "./bathymetry"
import { createSessionChoice } from "./session-choice"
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

/**
 * The reader's choice to see the sea floor (the default) or the plain sea,
 * kept for the browser session so that it holds from one map page to the
 * next. Returns the choice and a function that flips it.
 */
export const useSeaFloorChoice = createSessionChoice(BATHYMETRY_STORAGE_KEY)

/** Whether a map that has the sea floor shows it now */
export function useSeaFloorShown() {
  const { manifest } = useTerrainMode()
  const [wanted] = useSeaFloorChoice()
  return manifest?.bathymetry === true && wanted
}

/**
 * The reader's choice to have a map's legend and charts on the land (the
 * default) or at their usual places, kept for the browser session.
 */
export const useLandPanelsChoice = createSessionChoice("map:land-panels")
