import { describe, expect, test } from "vitest"

import { EMPTY_TRACKS, TrackBuffer } from "../../../fetchData"
import {
  buildTrailIndex,
  pathEndFrame,
  projectToLayer,
  PROJECTION_ZOOM,
  queryDriftersAt,
} from "../trailIndex"

/** Build a track buffer from per-drifter [lat, lng] tracks (all the same length). */
const toTracks = (tracks: [number, number][][]): TrackBuffer => ({
  frameCount: tracks[0].length,
  drifterCount: tracks.length,
  positions: Float32Array.from(
    tracks.flatMap((track) => track.flatMap(([lat, lng]) => [lng, lat]))
  ),
})

describe("projectToLayer", () => {
  const size = 256 * 2 ** PROJECTION_ZOOM

  test("puts (0, 0) at the centre of the world", () => {
    const { x, y } = projectToLayer(0, 0)
    expect(x).toBeCloseTo(size / 2, 6)
    expect(y).toBeCloseTo(size / 2, 6)
  })

  test("matches the Web Mercator (EPSG:3857) formula", () => {
    for (const [lat, lng] of [
      [48, -123],
      [46.725, -124.05],
      [47.6062, -122.3321],
    ]) {
      const phi = (lat * Math.PI) / 180
      const expectedX = ((lng + 180) / 360) * size
      const expectedY =
        (0.5 - Math.log(Math.tan(Math.PI / 4 + phi / 2)) / (2 * Math.PI)) * size
      const actual = projectToLayer(lat, lng)
      expect(actual.x).toBeCloseTo(expectedX, 4)
      expect(actual.y).toBeCloseTo(expectedY, 4)
    }
  })
})

describe("queryDriftersAt", () => {
  // Drifters 0 and 1 cross paths: 0 sits at A at frame 0, 1 reaches A at frame 3.
  // Drifter 2 stays far away.
  const A: [number, number] = [48.0, -123.0]
  const tracks = toTracks([
    [A, [48.0, -122.99], [48.0, -122.98], [48.0, -122.97]],
    [[48.001, -123.03], [48.001, -123.02], [48.001, -123.01], [48.001, -123.0]],
    [[47.5, -123.0], [47.5, -122.99], [47.5, -122.98], [47.5, -122.97]],
  ])
  const index = buildTrailIndex(tracks)
  const a = projectToLayer(...A)

  test("only matches drifters at the point at the given frame", () => {
    expect(queryDriftersAt(index, 0, a.x, a.y, 10).map((h) => h.id)).toEqual([0])
    expect(queryDriftersAt(index, 3, a.x, a.y, 10).map((h) => h.id)).toEqual([1])
    expect(queryDriftersAt(index, 1, a.x, a.y, 10)).toEqual([])
  })

  test("sorts nearest first and respects maxHits", () => {
    const hits = queryDriftersAt(index, 0, a.x, a.y, 100)
    expect(hits.map((h) => h.id)).toEqual([0, 1])
    expect(queryDriftersAt(index, 0, a.x, a.y, 100, 1).map((h) => h.id)).toEqual([0])
    // Float32 storage at ~300k layer units: sub-unit error is expected
    expect(hits[0].distance).toBeLessThan(0.05)
  })

  test("takes the nearest ones when too few are inside the radius", () => {
    const ids = (radius: number, minHits: number) =>
      queryDriftersAt(index, 0, a.x, a.y, radius, Infinity, minHits).map(
        (h) => h.id
      )
    expect(ids(10, 2)).toEqual([0, 1])
    // More than there are: all of them
    expect(ids(10, 5)).toEqual([0, 1, 2])
    // Enough inside: nothing is added
    expect(ids(100, 2)).toEqual([0, 1])
  })

  test("returns nothing for out-of-range frames or empty data", () => {
    expect(queryDriftersAt(index, -1, a.x, a.y, 10)).toEqual([])
    expect(queryDriftersAt(index, 4, a.x, a.y, 10)).toEqual([])
    expect(queryDriftersAt(buildTrailIndex(EMPTY_TRACKS), 0, 0, 0, 10)).toEqual([])
  })
})

describe("pathEndFrame", () => {
  const index = { frameCount: 721 }

  test("adds the duration to the start frame", () => {
    expect(pathEndFrame(index, 100, 240)).toBe(340)
  })

  test("is clipped at the end of the forecast", () => {
    expect(pathEndFrame(index, 600, 240)).toBe(720)
  })

  test("treats a zero or negative duration as no movement", () => {
    expect(pathEndFrame(index, 100, 0)).toBe(100)
    expect(pathEndFrame(index, 100, -5)).toBe(100)
  })
})
