import {
  interpolateBlues,
  interpolateGreens,
  interpolateLab,
  interpolateOrRd,
  interpolatePuOr,
  interpolatePurples,
  interpolateViridis,
  interpolateYlGnBu,
  piecewise,
  rgb,
} from "d3"

export type Interpolator = (t: number) => string

/**
 * Colours don't follow the site's theme: a value has the same colour on the
 * light and the dark map, so a screenshot or a remembered colour means the
 * same thing either way. Only the controls around the map change.
 */

/**
 * Anomalies are diverging: cool blue <-> warm red with a neutral light grey
 * midpoint, so "no change" reads as nothing.
 */
export function divergingBlueRed(): Interpolator {
  return piecewise(interpolateLab, [
    "#0e3d7e",
    "#2370cd",
    "#84b9f3",
    "#efefef",
    "#f3a6a0",
    "#d6393a",
    "#7a1517",
  ])
}

/**
 * Dates within a season: viridis, dark purple (early) to yellow (late).
 * Its lightness rises steadily, so earlier and later read without telling
 * hues apart, and it has no grey, which is kept for "no date".
 */
export function dateRamp(): Interpolator {
  return (t: number) => interpolateViridis(0.04 + t * 0.96)
}

/**
 * Earlier <-> later than usual: purple (the early end of dateRamp) through
 * near-white to orange. Not the blue-red of temperature anomalies, because
 * early and late are neither cold nor warm.
 */
export function divergingEarlyLate(): Interpolator {
  return (t: number) => interpolatePuOr(0.06 + t * 0.88)
}

/**
 * cmocean's `haline` and `thermal` (Thyng et al., 2016, Oceanography 29(3)),
 * the usual ramps for salinity and temperature in ocean model figures.
 * They change hue as well as lightness, so small differences in a large,
 * nearly uniform sea (a plume's edge, an upwelling front) still show. Stops
 * sampled from the published colormaps, joined in Lab.
 */
export function haline(): Interpolator {
  return piecewise(interpolateLab, [
    "#2a186c",
    "#16378f",
    "#0e5a8a",
    "#277586",
    "#3a8e84",
    "#4ea97c",
    "#73c266",
    "#acd65a",
    "#e7e58a",
    "#fdef9a",
  ])
}

export function thermal(): Interpolator {
  return piecewise(interpolateLab, [
    "#042333",
    "#18306b",
    "#3b3e9a",
    "#5f4f9c",
    "#83598f",
    "#a8638a",
    "#cd6c77",
    "#ec7f5c",
    "#f9a43f",
    "#f6d346",
    "#e8fa5b",
  ])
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
 * Magnitudes use one hue, light -> dark. The palest and darkest ends are
 * trimmed so low and high values stay visible against either map.
 */
export function sequential(name: SequentialName): Interpolator {
  const base = SEQUENTIAL[name]
  return (t: number) => base(0.12 + t * 0.83)
}

/** The same ramp with its ends swapped: dark for low values. */
export const reversed =
  (interpolate: Interpolator): Interpolator =>
  (t: number) =>
    interpolate(1 - t)

/**
 * For thin lines drawn straight on the basemap (current particles and
 * arrows): viridis, running towards whichever end stands out from the map,
 * so faster is brighter on the dark map and darker on the light one. This
 * is the one place colours do follow the theme: a line a pixel or two wide
 * has to contrast with the water behind it to be seen at all, and no
 * single ramp does that on both maps. Lightness changes steadily along
 * viridis, so the order reads without telling hues apart.
 */
export function lineRamp(onDark: boolean): Interpolator {
  return onDark
    ? (t: number) => interpolateViridis(0.32 + t * 0.68)
    : (t: number) => interpolateViridis(0.78 - t * 0.78)
}

export interface ColorScale {
  domain: [number, number]
  /** "log1p" spaces colours evenly in log(1 + value), for skewed quantities */
  transform: "linear" | "log1p"
  interpolate: Interpolator
  /** 256 colours packed as RGBA bytes (little-endian Uint32), uploaded as a texture */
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
