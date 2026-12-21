import { loadLandMask } from "./landMask"
import { buildTrackBuffer, type Track, type TrackBuffer } from "./trackBuffer"

function buildInWorker(tracks: Track[]): Promise<TrackBuffer> {
  return new Promise<TrackBuffer>((resolve, reject) => {
    const worker = new Worker(new URL("./tracks.worker.ts", import.meta.url), {
      type: "module",
    })
    worker.onmessage = ({ data }: MessageEvent<TrackBuffer>) => {
      worker.terminate()
      resolve(data)
    }
    worker.onerror = (event) => {
      worker.terminate()
      reject(new Error(event.message || "The tracks worker failed"))
    }
    worker.postMessage(tracks)
  })
}

/**
 * Interpolates a forecast's tracks, keeping them off the land. Finding the
 * ways round takes a second or two, so it is done in a worker; without one
 * (tests, or when it fails to load) it is done here.
 */
export async function buildTracks(tracks: Track[]): Promise<TrackBuffer> {
  if (typeof Worker !== "undefined")
    try {
      return await buildInWorker(tracks)
    } catch (error) {
      console.warn("Interpolating the drifters on the main thread.", error)
    }
  return buildTrackBuffer(tracks, await loadLandMask())
}
