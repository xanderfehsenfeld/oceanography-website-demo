import { curveCatmullRom } from "d3"

/** Frames drawn per hour-long step of the forecast */
export const FRAMES_PER_STEP = 10

/** How many frames a track of `pointCount` points becomes */
export const interpolatedFrameCount = (
  pointCount: number,
  framesPerStep: number = FRAMES_PER_STEP
) => (pointCount < 2 ? pointCount : (pointCount - 1) * framesPerStep + 1)

/**
 * Draws a centripetal Catmull-Rom spline (alpha 0.5) through one track and
 * writes `framesPerStep` evenly spaced points per step (by curve parameter)
 * into `out` as `[x, y]` pairs from `offset`, ending on the track's last point.
 * Each original point lands exactly on a frame.
 *
 * d3 works out the curve's Bezier segments; this samples them as d3 hands
 * them over, without building a path string or any per-point objects.
 *
 * Returns how many frames were written: `interpolatedFrameCount(xs.length)`.
 */
export function sampleSpline(
  xs: ArrayLike<number | string>,
  ys: ArrayLike<number | string>,
  out: Float32Array,
  offset: number,
  framesPerStep: number = FRAMES_PER_STEP
): number {
  let o = offset
  let cx = 0
  let cy = 0

  const segment = (
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    x: number,
    y: number
  ) => {
    // t = 1 is the next segment's t = 0, so it is left to that segment
    for (let i = 0; i < framesPerStep; i++) {
      const t = i / framesPerStep
      const mt = 1 - t
      const a = mt * mt * mt
      const b = 3 * mt * mt * t
      const c = 3 * mt * t * t
      const d = t * t * t
      out[o++] = a * cx + b * x1 + c * x2 + d * x
      out[o++] = a * cy + b * y1 + c * y2 + d * y
    }
    cx = x
    cy = y
  }

  const context = {
    moveTo(x: number, y: number) {
      cx = x
      cy = y
    },
    // d3 draws a two-point track as a line: a Bezier whose controls are its ends
    lineTo(x: number, y: number) {
      segment(cx, cy, x, y, x, y)
    },
    bezierCurveTo(
      x1: number,
      y1: number,
      x2: number,
      y2: number,
      x: number,
      y: number
    ) {
      segment(x1, y1, x2, y2, x, y)
    },
    closePath() {},
  }

  const n = Math.min(xs.length, ys.length)
  if (n === 0) return 0

  // d3's curve types expect a canvas or d3-path context; it only calls these
  const curve = curveCatmullRom.alpha(0.5)(
    context as unknown as CanvasRenderingContext2D
  )
  curve.lineStart()
  for (let i = 0; i < n; i++) curve.point(Number(xs[i]), Number(ys[i]))
  curve.lineEnd()

  // The last point
  out[o++] = cx
  out[o++] = cy

  return (o - offset) / 2
}
