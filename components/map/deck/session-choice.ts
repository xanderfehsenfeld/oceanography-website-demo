import { useSyncExternalStore } from "react"

/**
 * An on/off choice the reader makes on a map (show the sea floor, show
 * place names), on by default and kept for the browser session so that it
 * holds from one map page to the next. Returns a hook that gives the choice
 * and a function that flips it.
 */
export function createSessionChoice(storageKey: string) {
  // The choice, when sessionStorage cannot hold it
  let unstored: boolean | null = null
  const listeners = new Set<() => void>()
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }
  const read = () => {
    if (unstored !== null) return unstored
    try {
      return sessionStorage.getItem(storageKey) !== "off"
    } catch {
      // storage unavailable (private mode, sandboxed frame)
      return true
    }
  }
  const toggle = () => {
    const next = !read()
    try {
      sessionStorage.setItem(storageKey, next ? "on" : "off")
    } catch {
      unstored = next
    }
    listeners.forEach((listener) => listener())
  }

  return function useSessionChoice(): [boolean, () => void] {
    // the server cannot know the choice, and renders the default
    return [useSyncExternalStore(subscribe, read, () => true), toggle]
  }
}
