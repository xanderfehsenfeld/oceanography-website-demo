/// <reference lib="webworker" />
import { loadChunk, type ChunkRequest } from "./chunk"

/**
 * Fetches and decodes daily surface fields off the main thread, so the page
 * stays responsive while a day loads (inflating and cropping a day takes
 * tens of milliseconds).
 */
export interface WorkerRequest {
  id: number
  request: ChunkRequest
}

export type WorkerResponse =
  | { id: number; values: Float32Array }
  | { id: number; error: string }

const scope = self as unknown as DedicatedWorkerGlobalScope

scope.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const { id, request } = event.data
  try {
    const values = await loadChunk(request)
    scope.postMessage({ id, values } satisfies WorkerResponse, [values.buffer])
  } catch (e) {
    scope.postMessage({
      id,
      error: e instanceof Error ? e.message : String(e),
    } satisfies WorkerResponse)
  }
}
