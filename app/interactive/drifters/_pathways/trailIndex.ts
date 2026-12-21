import { TrackBuffer } from "../../fetchData"

/**
 * Zoom level (256 px tiles) of the layer-coordinate basis used for searching.
 * Any fixed zoom works; 11 is kept from the original Leaflet overlay.
 */
export const PROJECTION_ZOOM = 11

/**
 * Web Mercator (EPSG:3857) projection to pixel coordinates at `zoom`
 * (256 px tiles), without allocating objects — this runs for ~1.5M vertices.
 */
export function projectToLayer(
  lat: number,
  lng: number,
  zoom: number = PROJECTION_ZOOM
): { x: number; y: number } {
  const size = 256 * 2 ** zoom
  const maxLat = 85.0511287798
  const clampedLat = Math.max(Math.min(maxLat, lat), -maxLat)
  const sin = Math.sin((clampedLat * Math.PI) / 180)
  return {
    x: size * (0.5 + lng / 360),
    y: size * (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)),
  }
}

/**
 * All drifter positions in layer coordinates.
 * Frame `f` of drifter `d` is stored at index `d * frameCount + f`, so each
 * drifter's track is contiguous.
 */
export interface TrailIndex {
  drifterCount: number
  frameCount: number
  xs: Float32Array
  ys: Float32Array
}

export function buildTrailIndex({
  frameCount,
  drifterCount,
  positions,
}: TrackBuffer): TrailIndex {
  const xs = new Float32Array(drifterCount * frameCount)
  const ys = new Float32Array(drifterCount * frameCount)

  // Same drifter-major order as `positions`, one [lng, lat] pair per entry
  for (let i = 0; i < drifterCount * frameCount; i++) {
    const { x, y } = projectToLayer(positions[i * 2 + 1], positions[i * 2])
    xs[i] = x
    ys[i] = y
  }

  return { drifterCount, frameCount, xs, ys }
}

export interface DrifterHit {
  /** Drifter id (index into each frame's features) */
  id: number
  /** Distance from the query point at the queried frame, in layer units */
  distance: number
}

/**
 * Drifters within `radius` (layer units) of (x, y) at `frame`, nearest first,
 * capped at `maxHits`. When fewer than `minHits` are that close, the
 * `minHits` nearest ones wherever they are.
 */
export function queryDriftersAt(
  index: TrailIndex,
  frame: number,
  x: number,
  y: number,
  radius: number,
  maxHits = Infinity,
  minHits = 0
): DrifterHit[] {
  const { xs, ys, frameCount, drifterCount } = index
  if (frame < 0 || frame >= frameCount) return []

  const within = (limit: number) => {
    const limit2 = limit * limit
    const hits: DrifterHit[] = []
    for (let d = 0; d < drifterCount; d++) {
      const i = d * frameCount + frame
      const dx = xs[i] - x
      const dy = ys[i] - y
      const d2 = dx * dx + dy * dy
      if (d2 <= limit2) hits.push({ id: d, distance: Math.sqrt(d2) })
    }
    return hits.sort((a, b) => a.distance - b.distance)
  }

  const hits = within(radius)
  if (hits.length < minHits) return within(Infinity).slice(0, minHits)
  return hits.length > maxHits ? hits.slice(0, maxHits) : hits
}

/** Last frame a path drawn from `startFrame` for `durationFrames` reaches. */
export const pathEndFrame = (
  index: Pick<TrailIndex, "frameCount">,
  startFrame: number,
  durationFrames: number
) => Math.min(startFrame + Math.max(0, durationFrames), index.frameCount - 1)
