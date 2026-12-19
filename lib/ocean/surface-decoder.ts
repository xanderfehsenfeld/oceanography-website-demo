import { loadChunk, type ChunkRequest } from "./chunk"
import type { WorkerRequest, WorkerResponse } from "./surface-worker"

/**
 * Runs loadChunk in a Web Worker, falling back to the main thread where
 * workers aren't available (tests, very old browsers) or the worker fails
 * to start.
 */
interface Waiting {
  resolve: (values: Float32Array) => void
  reject: (error: Error) => void
  request: ChunkRequest
}

/** Several workers, so a few days can be fetched and decoded side by side. */
const POOL_SIZE = 4
let workers: Worker[] | null | undefined
let nextId = 1
let nextWorker = 0
const waiting = new Map<number, Waiting>()

function startWorker(): Worker {
  const w = new Worker(new URL("./surface-worker.ts", import.meta.url), {
    type: "module",
  })
  w.onmessage = (event: MessageEvent<WorkerResponse>) => {
    const entry = waiting.get(event.data.id)
    if (!entry) return
    waiting.delete(event.data.id)
    if ("error" in event.data) entry.reject(new Error(event.data.error))
    else entry.resolve(event.data.values)
  }
  w.onerror = () => {
    // The workers themselves are broken: finish what was queued on this
    // thread and stop using them.
    workers = null
    for (const [id, entry] of waiting) {
      waiting.delete(id)
      loadChunk(entry.request).then(entry.resolve, entry.reject)
    }
  }
  return w
}

function startWorkers(): Worker[] | null {
  if (typeof Worker === "undefined") return null
  try {
    return Array.from({ length: POOL_SIZE }, startWorker)
  } catch {
    return null
  }
}

export function loadChunkOffThread(
  request: ChunkRequest
): Promise<Float32Array> {
  if (workers === undefined) workers = startWorkers()
  if (!workers) return loadChunk(request)
  const w = workers[nextWorker++ % workers.length]
  // A root-relative URL would resolve against the worker script's location
  const url =
    typeof location === "undefined"
      ? request.url
      : new URL(request.url, location.href).href
  return new Promise((resolve, reject) => {
    const id = nextId++
    const absolute = { ...request, url }
    waiting.set(id, { resolve, reject, request: absolute })
    w.postMessage({ id, request: absolute } satisfies WorkerRequest)
  })
}
