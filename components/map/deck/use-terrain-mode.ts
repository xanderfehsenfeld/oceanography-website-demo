import { useEffect, useSyncExternalStore } from "react"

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
