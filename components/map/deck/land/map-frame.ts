import { createContext, useSyncExternalStore } from "react"

import type { LandPanel } from "./land-overlay"

/**
 * Set by a page whose map fills the window (ExplorerLayout, `about`). The
 * map then fills the frame around it, and nothing is kept beside or under
 * it: a panel without a place on the land becomes a chip.
 *
 * Null for a map that is a block in an ordinary page.
 *
 * In a file of its own so that reading it does not load the map code.
 */
export const MapFrameContext = createContext<{
  /** Panels that belong to the page rather than the map: its About card */
  panels: LandPanel[]
} | null>(null)

/** Window width from which a map fills the window: Tailwind's `md` */
const WIDE = "(min-width: 768px)"

/** Whether the window is wide enough for a map that fills it */
export const isWideWindow = () =>
  typeof window === "undefined" ||
  !window.matchMedia ||
  window.matchMedia(WIDE).matches

/**
 * The camera a map of the model area opens with when it fills the window,
 * as latitude, longitude and site zoom: on the coast and the Salish Sea,
 * close enough to read them, the open ocean to the west cut off; closer on
 * a wider window.
 */
export const fillingCamera = () => {
  const width = typeof window === "undefined" ? 1440 : window.innerWidth
  const zoom = 8.1 + 0.72 * Math.log2(width / 1440)
  return [
    47.7,
    -123.0,
    Math.round(Math.min(8.8, Math.max(7.5, zoom)) * 20) / 20,
  ]
}

const subscribe = (listener: () => void) => {
  const query = window.matchMedia?.(WIDE)
  query?.addEventListener("change", listener)
  return () => query?.removeEventListener("change", listener)
}

/** `isWideWindow`, kept up to date. The server takes the window for wide. */
export const useWideWindow = () =>
  useSyncExternalStore(subscribe, isWideWindow, () => true)
