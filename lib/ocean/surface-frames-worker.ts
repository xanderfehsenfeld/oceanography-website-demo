/// <reference lib="webworker" />
import { loadFrameMonth } from "./surface-frames"

/**
 * Fetches and decodes a month of playback frames off the main thread, so
 * playback does not stutter when the next month arrives.
 */
export interface FramesWorkerRequest {
  id: number
  /** absolute URL of the month file */
  url: string
  /** cells in one coarse frame */
  cells: number
  delta: boolean
}

export type FramesWorkerResponse =
  | { id: number; bytes: Uint8Array }
  | { id: number; error: string }

const scope = self as unknown as DedicatedWorkerGlobalScope

scope.onmessage = async (event: MessageEvent<FramesWorkerRequest>) => {
  const { id, url, cells, delta } = event.data
  try {
    const bytes = await loadFrameMonth(url, cells, delta)
    scope.postMessage({ id, bytes } satisfies FramesWorkerResponse, [
      bytes.buffer,
    ])
  } catch (e) {
    scope.postMessage({
      id,
      error: e instanceof Error ? e.message : String(e),
    } satisfies FramesWorkerResponse)
  }
}
