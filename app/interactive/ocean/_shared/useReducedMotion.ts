"use client"

import { useSyncExternalStore } from "react"

const QUERY = "(prefers-reduced-motion: reduce)"

// Absent in some environments (jsdom, where the docs pages are rendered in tests)
const media = () =>
  typeof window.matchMedia === "function" ? window.matchMedia(QUERY) : null

const subscribe = (onChange: () => void) => {
  const query = media()
  query?.addEventListener("change", onChange)
  return () => query?.removeEventListener("change", onChange)
}

/** Whether the system's "reduce motion" setting is on (false on the server). */
export function useReducedMotion() {
  return useSyncExternalStore(
    subscribe,
    () => media()?.matches ?? false,
    () => false
  )
}
