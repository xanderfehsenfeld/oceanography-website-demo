import { loadLandMask } from "./landMask"
import { buildTrackBuffer, type Track } from "./trackBuffer"

/** Interpolates one forecast off the main thread (see buildTracks.ts) */
const worker = self as unknown as {
  onmessage: ((event: MessageEvent<Track[]>) => void) | null
  postMessage(message: unknown, transfer: Transferable[]): void
}

worker.onmessage = async ({ data }) => {
  const tracks = buildTrackBuffer(data, await loadLandMask())
  worker.postMessage(tracks, [tracks.positions.buffer])
}
