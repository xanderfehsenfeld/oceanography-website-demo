import { buildTile, TileJob, TileMesh } from "./terrain-pipeline"
import type { WorkerRequest, WorkerResponse } from "./terrain.worker"

/**
 * Runs terrain tile jobs in the terrain worker, or on this thread when a
 * worker cannot be started (old browsers, tests).
 *
 * One worker for the page, started with the first tile and kept: starting a
 * worker per tile, as the loaders.gl one did, cost more than the meshing.
 */

interface Pending {
  job: TileJob
  signal?: AbortSignal
  resolve: (mesh: TileMesh) => void
  reject: (error: unknown) => void
  onAbort?: () => void
}

let worker: Worker | null | undefined
let nextId = 1
const pending = new Map<number, Pending>()

const settle = (id: number) => {
  const entry = pending.get(id)
  if (entry?.onAbort) entry.signal?.removeEventListener("abort", entry.onAbort)
  pending.delete(id)
  return entry
}

/** The worker is gone: finish what it was given on this thread. */
function abandonWorker() {
  worker?.terminate()
  worker = null
  for (const id of [...pending.keys()]) {
    const entry = settle(id)
    if (entry)
      buildTile(entry.job, entry.signal).then(entry.resolve, entry.reject)
  }
}

function getWorker() {
  if (worker !== undefined) return worker
  try {
    worker = new Worker(new URL("./terrain.worker.ts", import.meta.url), {
      type: "module",
    })
    worker.onmessage = ({ data }: MessageEvent<WorkerResponse>) => {
      const entry = settle(data.id)
      if (!entry) return
      if (data.type === "done") entry.resolve(data.mesh)
      else
        entry.reject(
          data.aborted
            ? new DOMException("Aborted", "AbortError")
            : new Error(data.message)
        )
    }
    // Fires when the worker script fails to load or throws outside a job
    worker.onerror = abandonWorker
  } catch {
    worker = null
  }
  return worker
}

/** Build one tile's mesh off the main thread. Rejects when aborted. */
export function loadTerrainTile(
  job: TileJob,
  signal?: AbortSignal
): Promise<TileMesh> {
  const target = getWorker()
  if (!target) return buildTile(job, signal)
  if (signal?.aborted)
    return Promise.reject(new DOMException("Aborted", "AbortError"))

  return new Promise((resolve, reject) => {
    const id = nextId++
    const entry: Pending = { job, signal, resolve, reject }
    if (signal) {
      entry.onAbort = () =>
        target.postMessage({ type: "abort", id } satisfies WorkerRequest)
      signal.addEventListener("abort", entry.onAbort)
    }
    pending.set(id, entry)
    target.postMessage({ type: "load", id, job } satisfies WorkerRequest)
  })
}
