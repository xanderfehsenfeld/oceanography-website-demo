import { WebMercatorViewport } from "@deck.gl/core"

import { toMercator } from "@/lib/home/projection"

/** Solves a small linear system by elimination with pivoting. */
function solve(rows: number[][]): number[] {
  const n = rows.length
  const m = rows.map((row) => [...row])
  for (let c = 0; c < n; c++) {
    let pivot = c
    for (let r = c + 1; r < n; r++)
      if (Math.abs(m[r][c]) > Math.abs(m[pivot][c])) pivot = r
    ;[m[c], m[pivot]] = [m[pivot], m[c]]
    for (let r = 0; r < n; r++) {
      if (r === c) continue
      const factor = m[r][c] / m[c][c]
      for (let k = c; k <= n; k++) m[r][k] -= factor * m[c][k]
    }
  }
  return m.map((row, i) => row[n] / row[i])
}

/**
 * How a tilted map shows sea level: the sea is a plane, so a 3 x 3 matrix
 * takes Web Mercator positions to pixels of the picture. With it the home
 * page places drifters on a picture of the map without loading the map's
 * code. The zoom is the site's, one more than deck.gl's.
 */
export function homographyOf(view: {
  lat: number
  lng: number
  zoom: number
  pitch: number
  width: number
  height: number
}): number[] {
  const { lat, lng, zoom, pitch, width, height } = view
  const viewport = new WebMercatorViewport({
    latitude: lat,
    longitude: lng,
    zoom: zoom - 1,
    pitch,
    width,
    height,
  })
  const rows: number[][] = []
  for (const [dx, dy] of [
    [-0.8, -0.5],
    [0.8, -0.5],
    [0.8, 0.4],
    [-0.8, 0.4],
  ]) {
    const [u, v] = viewport.project([lng + dx, lat + dy])
    const [x, y] = toMercator(lng + dx, lat + dy)
    rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u])
    rows.push([0, 0, 0, x, y, 1, -v * x, -v * y, v])
  }
  return [...solve(rows), 1]
}
