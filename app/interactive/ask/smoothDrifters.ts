import {
  loadDrifters,
  type DrifterSet,
} from "@/components/forecast-movie/drifters"
import type { DrifterSetId } from "@/components/forecast-movie/movies"
import { buildTracks } from "@/app/interactive/buildTracks"
import { FRAMES_PER_STEP } from "@/app/interactive/interpolate"
import type { TrackBuffer } from "@/app/interactive/trackBuffer"

/** Drifters with this many positions an hour */
export interface SmoothSet extends DrifterSet {
  perHour: number
}

/** `values` at every frame, straight from one to the next */
function atFrames(values: readonly number[]): number[] {
  const last = values.length - 1
  return Array.from(
    { length: Math.max(0, last * FRAMES_PER_STEP) + 1 },
    (_, frame) => {
      const i = Math.min(last - 1, Math.floor(frame / FRAMES_PER_STEP))
      if (i < 0) return values[0]
      return (
        values[i] + (values[i + 1] - values[i]) * (frame / FRAMES_PER_STEP - i)
      )
    }
  )
}

const coordinates = (
  { positions, frameCount }: TrackBuffer,
  drifter: number,
  k: 0 | 1
) =>
  Float32Array.from(
    { length: frameCount },
    (_, frame) => positions[(drifter * frameCount + frame) * 2 + k]
  )

/**
 * The newest drifters, their paths curved between the hours and kept off the
 * land, as on the drifter pages (buildTracks.ts)
 */
export async function loadSmoothDrifters(id: DrifterSetId): Promise<SmoothSet> {
  const { times, lon, lat } = await loadDrifters(id)
  // Up to where a drifter has stranded or left
  const afloat = (values: Float32Array) => {
    const end = values.findIndex((value) => !Number.isFinite(value))
    return Array.from(end < 0 ? values : values.subarray(0, end))
  }
  const buffer = await buildTracks(
    lon.map((xs, i) => ({ x: afloat(xs), y: afloat(lat[i]) }))
  )
  return {
    times: atFrames(times),
    lon: lon.map((_, i) => coordinates(buffer, i, 0)),
    lat: lon.map((_, i) => coordinates(buffer, i, 1)),
    perHour: FRAMES_PER_STEP,
  }
}

/** The same for paths that an answer brings with it, a position at `hours` */
export async function smoothPaths(
  paths: readonly [lng: number, lat: number][][],
  hours: readonly number[]
): Promise<{ path: [number, number][]; hours: number[] }[]> {
  const buffer = await buildTracks(
    paths.map((path) => ({
      x: path.map(([lng]) => lng),
      y: path.map(([, lat]) => lat),
    }))
  )
  const times = atFrames(hours)
  return paths.map((_, i) => {
    const lng = coordinates(buffer, i, 0)
    const lat = coordinates(buffer, i, 1)
    return { path: Array.from(lng, (x, k) => [x, lat[k]]), hours: times }
  })
}
