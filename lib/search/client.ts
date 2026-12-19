import type { SearchHit } from "./engine"
import type { WorkerRequest, WorkerResponse } from "./protocol"

export interface SearchResults {
  /** The query these answer. */
  text: string
  stage: "keyword" | "hybrid"
  hits: SearchHit[]
  suggestion?: string
}

export type IndexStatus = "loading" | "ready" | "failed"

type Listener<T> = (value: T) => void

const INDEX_URL = "/search/index.json"

let worker: Worker | null = null
let indexStatus: IndexStatus = "loading"
let lastQueryId = 0
let lastQueryText = ""
let onResults: Listener<SearchResults> | null = null
const statusListeners = new Set<Listener<IndexStatus>>()

const send = (message: WorkerRequest) => worker?.postMessage(message)

function setIndexStatus(status: IndexStatus) {
  indexStatus = status
  statusListeners.forEach((listener) => listener(status))
}

/**
 * Starts the search worker and has it fetch the index. Called when the
 * dialog first opens (or the visitor reaches for the search button), never
 * on page load: until then no search code or data is downloaded.
 */
export function startSearch() {
  if (worker || typeof Worker === "undefined") return

  worker = new Worker(new URL("./worker.ts", import.meta.url), {
    type: "module",
  })

  worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
    const message = event.data

    if (message.type === "ready") setIndexStatus("ready")
    if (message.type === "failed") setIndexStatus("failed")

    // Answers to anything but the latest keystroke are stale
    if (message.type === "results" && message.id === lastQueryId) {
      onResults?.({
        text: lastQueryText,
        stage: message.stage,
        hits: message.hits,
        suggestion: message.suggestion,
      })
    }
  }
  worker.onerror = () => setIndexStatus("failed")

  send({
    type: "init",
    indexUrl: new URL(INDEX_URL, window.location.origin).href,
  })
}

/**
 * Asks for results. `listener` is called once with keyword results, and
 * again if semantic search refines them; never for an older query.
 */
export function query(text: string, listener: Listener<SearchResults>) {
  startSearch()
  lastQueryId += 1
  lastQueryText = text
  onResults = listener
  send({ type: "query", id: lastQueryId, text })
}

/** Drops whatever answer is still on its way (the box was cleared). */
export function cancelQuery() {
  lastQueryId += 1
  onResults = null
}

export function getIndexStatus(): IndexStatus {
  return indexStatus
}

export function subscribeIndexStatus(listener: Listener<IndexStatus>) {
  statusListeners.add(listener)
  return () => {
    statusListeners.delete(listener)
  }
}
