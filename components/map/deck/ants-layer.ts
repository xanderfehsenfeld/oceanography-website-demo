import { TripsLayer, TripsLayerProps } from "@deck.gl/geo-layers"

/**
 * "Marching ants": an animated dashed line. Gaps are transparent.
 *
 * TripsLayer already interpolates a per-vertex value (`getTimestamps`) along
 * each path into the fragment shader as `vTime`. We feed it the cumulative
 * distance along the path in metres, then replace TripsLayer's fragment
 * filter with a repeating dash. The uniforms TripsLayer already uploads are
 * reused:
 *   trips.currentTime -> dash offset (metres)
 *   trips.trailLength -> dash period (metres)
 * Because the period is set from the current metres-per-pixel, the dashes keep
 * a constant on-screen size at any zoom.
 */

/** Fraction of each period that is drawn (4px dash, 3px gap). */
export const ANTS_DASH_PX = 4
export const ANTS_GAP_PX = 3
const DASH_FRACTION = ANTS_DASH_PX / (ANTS_DASH_PX + ANTS_GAP_PX)

export type AntsLayerProps<DataT> = Omit<
  TripsLayerProps<DataT>,
  "currentTime" | "trailLength" | "fadeTrail"
> & {
  /** Offset of the dash pattern along the path, in metres. */
  dashOffset: number
  /** Length of one dash + gap, in metres. */
  dashPeriod: number
}

class AntsPathLayer<DataT = unknown> extends TripsLayer<DataT> {
  static layerName = "AntsPathLayer"

  getShaders() {
    const shaders = super.getShaders()
    shaders.inject = {
      ...shaders.inject,
      "fs:DECKGL_FILTER_COLOR": `\
if (mod(vTime - trips.currentTime, trips.trailLength) > trips.trailLength * ${DASH_FRACTION.toFixed(4)}) {
  discard;
}
`,
    }
    return shaders
  }
}

export function antsLayer<DataT>({
  dashOffset,
  dashPeriod,
  ...props
}: AntsLayerProps<DataT>) {
  return new AntsPathLayer<DataT>({
    ...(props as TripsLayerProps<DataT>),
    fadeTrail: false,
    currentTime: dashOffset,
    trailLength: Math.max(dashPeriod, 1e-6),
  })
}

/** Cumulative distance (metres) at each vertex of a flat [lng, lat, ...] path. */
export function cumulativeMeters(path: Float32Array | number[]): Float32Array {
  const n = path.length / 2
  const out = new Float32Array(n)
  const R = 6371008.8
  const toRad = Math.PI / 180
  for (let i = 1; i < n; i++) {
    const lng0 = path[(i - 1) * 2] * toRad
    const lat0 = path[(i - 1) * 2 + 1] * toRad
    const lng1 = path[i * 2] * toRad
    const lat1 = path[i * 2 + 1] * toRad
    // Equirectangular approximation: plenty for metre-scale steps
    const x = (lng1 - lng0) * Math.cos((lat0 + lat1) / 2)
    const y = lat1 - lat0
    out[i] = out[i - 1] + Math.sqrt(x * x + y * y) * R
  }
  return out
}

/** Metres per screen pixel for deck's 512px-tile Web Mercator at zoom/latitude. */
export function metersPerPixel(zoom: number, latitude: number) {
  return (
    (40075016.686 * Math.cos((latitude * Math.PI) / 180)) /
    (512 * Math.pow(2, zoom))
  )
}
