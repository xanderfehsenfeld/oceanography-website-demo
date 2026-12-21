import { TripsLayer, type TripsLayerProps } from "@deck.gl/geo-layers"

import { positionIndex, type TrackBuffer } from "@/app/interactive/fetchData"

import { DRIFT_RAMP } from "./drifter-style"

// ─── tails ───────────────────────────────────────────────────────────────────

/** How far back a drifter's tail reaches, in frames (3 hours) */
const TAIL_FRAMES = 30
const TAIL_STEP = 3
const TAIL_POINTS = TAIL_FRAMES / TAIL_STEP + 1

/**
 * Where every drifter was in the last hours before `frame`, as the data of a
 * TripsLayer: `TAIL_POINTS` points each, timed 0 (oldest) to TAIL_FRAMES.
 */
export function tailData(tracks: TrackBuffer, frame: number) {
  const count = tracks.drifterCount
  const paths = new Float32Array(count * TAIL_POINTS * 2)
  const times = new Float32Array(count * TAIL_POINTS)
  const startIndices = new Array<number>(count)
  for (let d = 0, o = 0; d < count; d++) {
    startIndices[d] = o
    for (let k = 0; k < TAIL_POINTS; k++, o++) {
      const at = Math.max(0, frame - TAIL_FRAMES + k * TAIL_STEP)
      const i = positionIndex(tracks, d, at)
      paths[o * 2] = tracks.positions[i]
      paths[o * 2 + 1] = tracks.positions[i + 1]
      times[o] = k * TAIL_STEP
    }
  }
  return {
    length: count,
    startIndices,
    attributes: {
      getPath: { value: paths, size: 2 },
      getTimestamps: { value: times, size: 1 },
    },
  }
}

export const TAIL_PROPS = {
  currentTime: TAIL_FRAMES,
  trailLength: TAIL_FRAMES,
  fadeTrail: true,
} as const

// ─── paths coloured by time ──────────────────────────────────────────────────

const glsl = ([r, g, b]: number[]) =>
  `vec3(${[r, g, b].map((c) => (c / 255).toFixed(4)).join(", ")})`

/**
 * Paths drawn up to `currentTime` and coloured by when each part was
 * travelled, along DRIFT_RAMP from time 0 to `duration`. Of the colour given,
 * only the alpha is used. (`duration` travels in the uniform TripsLayer has
 * for the length of a fading trail, which these do not have.)
 */
class DriftPathLayer<DataT = unknown> extends TripsLayer<DataT> {
  static layerName = "DriftPathLayer"

  getShaders() {
    const shaders = super.getShaders()
    const [first, ...rest] = DRIFT_RAMP
    shaders.inject = {
      ...shaders.inject,
      "fs:DECKGL_FILTER_COLOR": `\
if (vTime > trips.currentTime) discard;
{
  float at = clamp(vTime / trips.trailLength, 0.0, 1.0) * ${rest.length.toFixed(1)};
  vec3 ramp = ${glsl(first)};
${rest
  .map(
    (stop, i) =>
      `  ramp = mix(ramp, ${glsl(stop)}, clamp(at - ${i.toFixed(1)}, 0.0, 1.0));`
  )
  .join("\n")}
  color.rgb = ramp;
}
`,
    }
    return shaders
  }
}

export function driftPathLayer<DataT>({
  duration,
  ...props
}: Omit<TripsLayerProps<DataT>, "trailLength" | "fadeTrail"> & {
  duration: number
}) {
  return new DriftPathLayer<DataT>({
    ...(props as TripsLayerProps<DataT>),
    fadeTrail: false,
    trailLength: Math.max(duration, 1e-6),
  })
}
