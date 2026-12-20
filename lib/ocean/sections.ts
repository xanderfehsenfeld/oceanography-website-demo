import { unshuffle } from "./bytes"
import type { Encoding16, SectionDefinition } from "./types"

/**
 * Readers and geometry for the water-column sections written by
 * backend/oceanpipe/sections.py.
 *
 * A section is a row of stations along a line. The model's 30 layers follow
 * the sea floor, so every station has its own layer depths: arrays here are
 * station-major, `stations * layers` long, with layer 0 at the sea floor and
 * the last layer at the surface (the model's own order).
 */

const NO_DATA_16 = 65535

/**
 * Decode a section file: two-byte values, byte-shuffled (all low bytes, then
 * all high bytes). Mirrors Encoding16 and shuffle16 in sections.py.
 */
export function decodeUint16(
  bytes: Uint8Array,
  { min, max }: Encoding16
): Float32Array {
  const plain = unshuffle(bytes, 2)
  const n = plain.length >> 1
  const out = new Float32Array(n)
  const step = (max - min) / (NO_DATA_16 - 1)
  for (let i = 0; i < n; i++) {
    const q = plain[2 * i] | (plain[2 * i + 1] << 8)
    out[i] = q === NO_DATA_16 ? NaN : min + q * step
  }
  return out
}

/** Little-endian float32 values (the layer depths file). */
export function readFloat32(bytes: Uint8Array): Float32Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const out = new Float32Array(bytes.byteLength >> 2)
  for (let i = 0; i < out.length; i++) out[i] = view.getFloat32(i * 4, true)
  return out
}

/** Index of the entry of an ascending list nearest to `x`. */
export function nearestIndex(sorted: ArrayLike<number>, x: number): number {
  let lo = 0
  let hi = sorted.length - 1
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1
    if (sorted[mid] <= x) lo = mid
    else hi = mid
  }
  return Math.abs(sorted[lo] - x) <= Math.abs(sorted[hi] - x) ? lo : hi
}

/**
 * The layer of a station whose centre is nearest to `depth` (m below the
 * surface). `depths` is station-major with layer 0 deepest.
 */
export function layerAtDepth(
  depths: ArrayLike<number>,
  layers: number,
  station: number,
  depth: number
): number {
  const base = station * layers
  let best = 0
  let bestOff = Infinity
  for (let k = 0; k < layers; k++) {
    const off = Math.abs(depths[base + k] - depth)
    if (off < bestOff) {
      bestOff = off
      best = k
    }
  }
  return best
}

/**
 * The station nearest to a point on the map and how far away it is, in km
 * on a local flat map (plenty for "which station is under the pointer").
 */
export function nearestStation(
  section: Pick<SectionDefinition, "lon" | "lat">,
  lng: number,
  lat: number
): { station: number; km: number } {
  const kx = 111.32 * Math.cos((lat * Math.PI) / 180)
  let station = 0
  let best = Infinity
  for (let i = 0; i < section.lon.length; i++) {
    const d = Math.hypot(
      (section.lon[i] - lng) * kx,
      (section.lat[i] - lat) * 110.54
    )
    if (d < best) {
      best = d
      station = i
    }
  }
  return { station, km: best }
}

/** The named place within `withinKm` of a distance along the line, if any. */
export function placeNear(
  places: SectionDefinition["places"],
  km: number,
  withinKm: number
): string | null {
  let best: string | null = null
  let bestOff = withinKm
  for (const p of places) {
    const off = Math.abs(p.km - km)
    if (off <= bestOff) {
      bestOff = off
      best = p.name
    }
  }
  return best
}

/**
 * Mean of each frame, each cell weighted by the water it stands for (its
 * layer's thickness times the distance to its neighbouring stations), so
 * the many thin layers near the surface don't outvote the deep water.
 */
export function frameMeans(
  values: Float32Array,
  frames: number,
  section: Pick<SectionDefinition, "km" | "seabed">,
  depths: ArrayLike<number>,
  layers: number
): Float32Array {
  const stations = section.km.length
  const weights = new Float64Array(stations * layers)
  let total = 0
  for (let s = 0; s < stations; s++) {
    const left = section.km[Math.max(0, s - 1)]
    const right = section.km[Math.min(stations - 1, s + 1)]
    const width = (right - left) / 2
    for (let k = 0; k < layers; k++) {
      // a layer reaches halfway to the centres above and below it
      const below = k === 0 ? section.seabed[s] : depths[s * layers + k - 1]
      const above = k === layers - 1 ? 0 : depths[s * layers + k + 1]
      const mid = depths[s * layers + k]
      const thickness =
        (k === 0 ? below - mid : (below - mid) / 2) +
        (k === layers - 1 ? mid - above : (mid - above) / 2)
      weights[s * layers + k] = width * thickness
      total += width * thickness
    }
  }
  const size = stations * layers
  const out = new Float32Array(frames)
  for (let f = 0; f < frames; f++) {
    let sum = 0
    for (let i = 0; i < size; i++) sum += values[f * size + i] * weights[i]
    out[f] = sum / total
  }
  return out
}

/**
 * Smooth every frame along the line, layer by layer, with a 1-4-6-4-1
 * filter over neighbouring stations (about 5 km). Used for the velocity:
 * the lines follow the deepest water, and from one station to the next the
 * weak mean flow there flickers in direction, which hides the layers it
 * forms.
 */
export function smoothAlongLine(
  values: Float32Array,
  stations: number,
  layers: number
): Float32Array {
  const out = new Float32Array(values.length)
  const size = stations * layers
  const weights = [1 / 16, 4 / 16, 6 / 16, 4 / 16, 1 / 16]
  for (let start = 0; start < values.length; start += size) {
    for (let s = 0; s < stations; s++) {
      for (let w = 0; w < weights.length; w++) {
        // the ends of the line repeat their last station
        const from = Math.min(stations - 1, Math.max(0, s + w - 2))
        const source = start + from * layers
        const target = start + s * layers
        for (let k = 0; k < layers; k++)
          out[target + k] += weights[w] * values[source + k]
      }
    }
  }
  return out
}
