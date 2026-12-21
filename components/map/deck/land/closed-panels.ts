import { useSyncExternalStore } from "react"

const STORAGE_KEY = "map:closed-panels"
const NONE: ReadonlySet<string> = new Set()

let closed: ReadonlySet<string> | null = null
const listeners = new Set<() => void>()

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

const read = (): ReadonlySet<string> => {
  if (closed) return closed
  try {
    const stored: unknown = JSON.parse(
      sessionStorage.getItem(STORAGE_KEY) ?? "[]"
    )
    closed = new Set(
      Array.isArray(stored) ? stored.filter((id) => typeof id === "string") : []
    )
  } catch {
    // storage unavailable, or not what this file wrote
    closed = NONE
  }
  return closed
}

/** Close a panel (it becomes a chip), or let it back on the land. */
export function setPanelClosed(id: string, isClosed: boolean) {
  const before = read()
  if (before.has(id) === isClosed) return
  const after = new Set(before)
  if (isClosed) after.add(id)
  else after.delete(id)
  closed = after
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify([...after]))
  } catch {
    // kept in memory only
  }
  listeners.forEach((listener) => listener())
}

/**
 * The ids of the land panels the reader has closed, kept for the browser
 * session: a panel closed on one map page stays closed on the next one that
 * has it.
 */
export const useClosedPanels = () =>
  useSyncExternalStore(subscribe, read, () => NONE)
