import {
  interpolateBlues,
  interpolateGreens,
  interpolateLab,
  interpolateOrRd,
  interpolatePurples,
  interpolateYlGnBu,
  piecewise,
  rgb,
} from "d3"

import type { OceanGrid, Raster } from "./grid"

export type Interpolator = (t: number) => string

/**
 * Anomalies are diverging: cool blue <-> warm red with a neutral grey
 * midpoint, so "no change" reads as nothing. The grey and the arm lightness
 * are stepped separately for light and dark map backgrounds.
 */
export function divergingBlueRed(isDark: boolean): Interpolator {
  const stops = isDark
    ? [
        "#9dc8f7",
        "#338ced",
        "#1757ac",
        "#383838",
        "#a12a2b",
        "#eb6263",
        "#f7b0ad",
      ]
    : [
        "#0e3d7e",
        "#2370cd",
        "#84b9f3",
        "#efefef",
        "#f3a6a0",
        "#d6393a",
        "#7a1517",
      ]
  return piecewise(interpolateLab, stops)
}

const SEQUENTIAL = {
  oranges: interpolateOrRd,
  blues: interpolateBlues,
  purples: interpolatePurples,
  greens: interpolateGreens,
  tealblues: interpolateYlGnBu,
} as const

export type SequentialName = keyof typeof SEQUENTIAL

/**
 * Magnitudes use one hue, light -> dark. On a dark map the ramp is flipped so
 * larger values still stand out more from the background. The palest and
 * darkest ends are trimmed so low values stay visible against either map.
 */
export function sequential(
  name: SequentialName,
  isDark: boolean
): Interpolator {
  const base = SEQUENTIAL[name]
  return (t: number) => base(isDark ? 0.95 - t * 0.8 : 0.12 + t * 0.83)
}

export interface ColorScale {
  domain: [number, number]
  /** "log1p" spaces colours evenly in log(1 + value), for skewed quantities */
  transform: "linear" | "log1p"
  interpolate: Interpolator
  /** 256 colours packed as ImageData-ready RGBA (little-endian Uint32) */
  lut: Uint32Array
}

const ALPHA = 235

export function makeColorScale(
  interpolate: Interpolator,
  domain: [number, number],
  transform: ColorScale["transform"] = "linear"
): ColorScale {
  const lut = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    const c = rgb(interpolate(i / 255))
    lut[i] =
      ((ALPHA << 24) |
        (Math.round(c.b) << 16) |
        (Math.round(c.g) << 8) |
        Math.round(c.r)) >>>
      0
  }
  return { domain, transform, interpolate, lut }
}

/** Position of a value along the scale, 0..1 (clamped). */
export function scalePosition(scale: ColorScale, v: number): number {
  const f = scale.transform === "log1p" ? Math.log1p : (x: number) => x
  const lo = f(scale.domain[0])
  const hi = f(scale.domain[1])
  const t = (f(v) - lo) / (hi - lo)
  return t < 0 ? 0 : t > 1 ? 1 : t
}

/** Inverse of scalePosition, for legend ticks. */
export function scaleValue(scale: ColorScale, t: number): number {
  const lo = scale.domain[0]
  const hi = scale.domain[1]
  if (scale.transform === "log1p") {
    return Math.expm1(Math.log1p(lo) + t * (Math.log1p(hi) - Math.log1p(lo)))
  }
  return lo + t * (hi - lo)
}

export const colorFor = (scale: ColorScale, v: number) =>
  scale.interpolate(scalePosition(scale, v))

/**
 * Paint grid values into an RGBA pixel buffer laid out like `raster`
 * (transparent where there is no data).
 */
export function paintRaster(
  values: Float32Array,
  grid: OceanGrid,
  raster: Raster,
  scale: ColorScale,
  out: Uint32Array
): void {
  const { width, height, colOf, rowOf } = raster
  const { lut } = scale
  const isLog = scale.transform === "log1p"
  const lo = isLog ? Math.log1p(scale.domain[0]) : scale.domain[0]
  const hi = isLog ? Math.log1p(scale.domain[1]) : scale.domain[1]
  const k = 255 / (hi - lo)

  // Colour each grid cell once, then copy cells out to pixels: the raster
  // has several pixels per cell.
  const cellColors = new Uint32Array(values.length)
  for (let i = 0; i < values.length; i++) {
    const v = values[i]
    if (v !== v) continue // NaN: land / no data stays transparent
    const t = ((isLog ? Math.log1p(v) : v) - lo) * k
    cellColors[i] = lut[t < 0 ? 0 : t > 255 ? 255 : Math.round(t)]
  }
  for (let y = 0; y < height; y++) {
    const base = rowOf[y] * grid.cols
    const line = y * width
    for (let x = 0; x < width; x++) out[line + x] = cellColors[base + colOf[x]]
  }
}
