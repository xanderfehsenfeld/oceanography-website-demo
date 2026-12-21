import { LandRouter } from "./avoidLand"
import {
  FRAMES_PER_STEP,
  interpolatedFrameCount,
  sampleSpline,
} from "./interpolate"
import type { LandMask } from "./landMask"

/** One drifter's forecast positions, as the data service sends them */
export interface Track {
  /** Longitudes (the service sends them as strings, e.g. "-122.895") */
  x: (number | string)[]
  /** Latitudes */
  y: (number | string)[]
}

/**
 * Every drifter's interpolated positions in one flat array.
 *
 * Drifter-major: the `[lng, lat]` of drifter `d` at frame `f` is at
 * `positions[(d * frameCount + f) * 2]`, so each drifter's track is one
 * contiguous run.
 */
export interface TrackBuffer {
  frameCount: number
  drifterCount: number
  positions: Float32Array
}

export const EMPTY_TRACKS: TrackBuffer = {
  frameCount: 0,
  drifterCount: 0,
  positions: new Float32Array(0),
}

/** Index into `positions` of drifter `drifter`'s longitude at `frame` */
export const positionIndex = (
  { frameCount }: TrackBuffer,
  drifter: number,
  frame: number
) => (drifter * frameCount + frame) * 2

/**
 * Interpolates every track (see `sampleSpline`) straight into a
 * `TrackBuffer`. Tracks normally all have the same number of points; a
 * shorter one holds its last position to the end. With a land mask, steps
 * that would cross land go round it (see `LandRouter`).
 */
export const buildTrackBuffer = (
  tracks: Track[],
  landMask: LandMask | null = null
): TrackBuffer => {
  const pointCount = (t: Track) => Math.min(t.x.length, t.y.length)
  const drifterCount = tracks.length
  const frameCount = interpolatedFrameCount(
    tracks.reduce((max, t) => Math.max(max, pointCount(t)), 0)
  )
  if (!frameCount) return EMPTY_TRACKS

  const positions = new Float32Array(drifterCount * frameCount * 2)
  const router = landMask && new LandRouter(landMask)

  for (let d = 0; d < drifterCount; d++) {
    const start = d * frameCount * 2
    const end = start + frameCount * 2
    const written = sampleSpline(tracks[d].x, tracks[d].y, positions, start)
    router?.reroute(
      positions,
      start,
      pointCount(tracks[d]) - 1,
      FRAMES_PER_STEP
    )

    if (written === 0) {
      positions.fill(NaN, start, end)
    } else {
      const last = start + (written - 1) * 2
      for (let i = last + 2; i < end; i += 2) {
        positions[i] = positions[last]
        positions[i + 1] = positions[last + 1]
      }
    }
  }

  return { frameCount, drifterCount, positions }
}
