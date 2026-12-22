import { contours } from "d3"

import type { OceanGrid } from "@/lib/ocean/grid"

/**
 * Lines of equal sea-floor depth (the movies' 200 m "shelf break"), as
 * [lon, lat] paths.
 *
 * d3's contours are filled areas; their rings run along the edge of the
 * grid wherever deep water meets it, so those stretches are dropped and a
 * ring is cut into the lines between them.
 */
export function isobaths(
  depth: ArrayLike<number>,
  grid: Pick<OceanGrid, "rows" | "cols" | "lat" | "lon">,
  levels: number[]
): { depth: number; path: [number, number][] }[] {
  const { rows, cols } = grid
  // Land and missing cells count as shallow, so no line runs along the coast
  const values = new Float64Array(rows * cols)
  for (let i = 0; i < values.length; i++) {
    const d = depth[i]
    values[i] = d === d ? d : 0
  }
  const at = (edges: ArrayLike<number>, f: number) => {
    // contour coordinates put cell i's value at i + 0.5
    const x = Math.min(edges.length - 1, Math.max(0, f - 0.5))
    const i = Math.min(edges.length - 2, Math.floor(x))
    return edges[i] + (edges[i + 1] - edges[i]) * (x - i)
  }
  const onEdge = ([x, y]: number[]) =>
    x <= 0.5 || y <= 0.5 || x >= cols - 0.5 || y >= rows - 0.5

  const out: { depth: number; path: [number, number][] }[] = []
  for (const shape of contours().size([cols, rows]).thresholds(levels)(
    values as unknown as number[]
  )) {
    for (const polygon of shape.coordinates)
      for (const ring of polygon) {
        let path: [number, number][] = []
        const flush = () => {
          if (path.length > 1) out.push({ depth: shape.value, path })
          path = []
        }
        for (const point of ring) {
          if (onEdge(point)) {
            flush()
            continue
          }
          path.push([at(grid.lon, point[0]), at(grid.lat, point[1])])
        }
        flush()
      }
  }
  return out
}
