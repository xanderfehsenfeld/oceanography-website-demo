import type { Track } from "@/app/interactive/trackBuffer"

import { projectOnPicture, type MapPicture } from "./projection"

/** Every drifter's hourly positions, in pixels of the map's picture */
export interface Drift {
  drifters: number
  /** Hourly positions per drifter */
  steps: number
  /** Drifter by drifter: x, y of each hour */
  xy: Float32Array
}

export function buildDrift(tracks: Track[], picture: MapPicture): Drift {
  const steps = tracks[0]?.x.length ?? 0
  const xy = new Float32Array(tracks.length * steps * 2)
  tracks.forEach((track, d) => {
    for (let s = 0; s < steps; s++) {
      const [x, y] = projectOnPicture(
        picture,
        Number(track.x[s]),
        Number(track.y[s])
      )
      xy[(d * steps + s) * 2] = x
      xy[(d * steps + s) * 2 + 1] = y
    }
  })
  return { drifters: tracks.length, steps, xy }
}

/**
 * Where a drifter is at a time between two hours (Catmull-Rom, so it does
 * not turn sharply on the hour). `axis` is 0 for x and 1 for y.
 */
export function driftAt(
  { steps, xy }: Drift,
  drifter: number,
  time: number,
  axis: 0 | 1
): number {
  const last = steps - 1
  const t = Math.min(last, Math.max(0, time))
  const i = Math.min(last - 1, Math.floor(t))
  const f = t - i
  const at = (s: number) =>
    xy[(drifter * steps + Math.min(last, Math.max(0, s))) * 2 + axis]
  const [a, b, c, d] = [at(i - 1), at(i), at(i + 1), at(i + 2)]
  return (
    b +
    0.5 *
      f *
      (c - a + f * (2 * a - 5 * b + 4 * c - d + f * (3 * (b - c) + d - a)))
  )
}

/**
 * The forecast's labels ("12/20/2026 - 04PM PST") as "Sun, Dec 20, 4 PM".
 * They are Pacific time already, so the parts are used as they stand.
 */
export function formatHour(label: string): string {
  const match = /^(\d+)\/(\d+)\/(\d+) - (\d+)([AP]M)/.exec(label)
  if (!match) return label
  const [, month, day, year, hour, half] = match
  const date = new Date(Date.UTC(+year, +month - 1, +day))
  const text = date.toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  })
  return `${text}, ${+hour} ${half}`
}
