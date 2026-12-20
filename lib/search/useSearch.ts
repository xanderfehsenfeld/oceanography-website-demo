import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"

import {
  cancelQuery,
  getIndexStatus,
  getSemanticStatus,
  query,
  startSearch,
  subscribeIndexStatus,
  subscribeSemanticStatus,
  type IndexStatus,
  type SearchResults,
} from "./client"
import { mergeResults } from "./merge"
import type { SemanticStatus } from "./protocol"

const loading = (): IndexStatus => "loading"
const off = (): SemanticStatus => "off"

/**
 * The search box's text and the results for it, as they arrive from the
 * worker: keyword results first, then (when semantic search is on) the
 * refined list, merged in so that nothing moves under the visitor's cursor.
 */
export function useSearch() {
  const [text, setTextState] = useState("")
  const [results, setResults] = useState<SearchResults | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const indexStatus = useSyncExternalStore(
    subscribeIndexStatus,
    getIndexStatus,
    loading
  )

  const semanticStatus = useSyncExternalStore(
    subscribeSemanticStatus,
    getSemanticStatus,
    off
  )

  // Read inside the worker's callback, which outlives a render
  const current = useRef<SearchResults | null>(null)
  const selected = useRef<string | null>(null)
  // True once the visitor has moved the selection for the current query
  const touched = useRef(false)

  const select = useCallback((id: string | null) => {
    selected.current = id
    setSelectedId(id)
  }, [])

  const show = useCallback((next: SearchResults | null) => {
    current.current = next
    setResults(next)
  }, [])

  // Fetch the index as soon as the dialog is up, before the first keystroke
  useEffect(() => {
    startSearch()
  }, [])

  const setText = useCallback(
    (next: string) => {
      setTextState(next)

      const trimmed = next.trim()
      if (!trimmed) {
        cancelQuery()
        show(null)
        select(null)
        return
      }

      query(trimmed, (incoming) => {
        const shown = current.current
        const refining =
          incoming.stage === "hybrid" &&
          shown !== null &&
          shown.text === trimmed

        if (!refining) {
          // A new query: the first result is selected, so Enter always works
          touched.current = false
          show(incoming)
          select(incoming.hits[0]?.id ?? null)
          return
        }

        const hits = mergeResults(
          shown.hits,
          incoming.hits,
          touched.current ? selected.current : null
        )
        show({ ...incoming, hits })
        if (!touched.current) select(hits[0]?.id ?? null)
      })
    },
    [select, show]
  )

  /** Call when the visitor moves the selection (arrow keys, pointer). */
  const markTouched = useCallback(() => {
    touched.current = true
  }, [])

  return {
    text,
    setText,
    results,
    indexStatus,
    semanticStatus,
    selectedId,
    select,
    markTouched,
  }
}
