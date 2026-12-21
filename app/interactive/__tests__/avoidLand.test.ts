import { readFileSync } from "node:fs"
import { describe, expect, test } from "vitest"

import { spreadFrames } from "../avoidLand"
import { FRAMES_PER_STEP } from "../interpolate"
import {
  cellToLat,
  cellToLng,
  decodeLandMask,
  encodeLandMask,
  isLand,
  LandMask,
  latToCell,
  lngToCell,
} from "../landMask"
import { buildTrackBuffer, Track, TrackBuffer } from "../trackBuffer"

const COL0 = 83000
const ROW0 = 181000

/** A mask from a drawing: `land(col, row)`, in cells of the mask */
function maskOf(land: (c: number, r: number) => boolean, size = 200): LandMask {
  const stride = (size + 7) >> 3
  const bits = new Uint8Array(stride * size)
  for (let r = 0; r < size; r++)
    for (let c = 0; c < size; c++)
      if (land(c, r)) bits[r * stride + (c >> 3)] |= 1 << (c & 7)
  return { col0: COL0, row0: ROW0, cols: size, rows: size, bits }
}

const trackOf = (...points: [number, number][]): Track => ({
  x: points.map(([c]) => cellToLng(COL0 + c + 0.5)),
  y: points.map(([, r]) => cellToLat(ROW0 + r + 0.5)),
})

/** The track as it is drawn: which of its cells are land, and its length */
function drawn(tracks: TrackBuffer, mask: LandMask) {
  let land = 0
  let length = 0
  for (let f = 1; f < tracks.frameCount; f++) {
    const [ax, ay, bx, by] = tracks.positions.slice(f * 2 - 2, f * 2 + 2)
    const [x0, y0, x1, y1] = [
      lngToCell(ax),
      latToCell(ay),
      lngToCell(bx),
      latToCell(by),
    ]
    length += Math.hypot(x1 - x0, y1 - y0)
    for (let i = 0; i <= 100; i++) {
      const t = i / 100
      if (
        isLand(
          mask,
          Math.floor(x0 + (x1 - x0) * t),
          Math.floor(y0 + (y1 - y0) * t)
        )
      )
        land++
    }
  }
  return { land, length }
}

// A peninsula 10 cells wide, from the top of the map down to row 100
const peninsula = maskOf((c, r) => c >= 95 && c < 105 && r < 100)

describe("tracks near land", () => {
  test("go round a peninsula, not across it", () => {
    const track = trackOf([80, 80], [120, 80])
    expect(drawn(buildTrackBuffer([track]), peninsula).land).toBeGreaterThan(0)

    const { land, length } = drawn(
      buildTrackBuffer([track], peninsula),
      peninsula
    )
    // A corner may clip the edge of a cell
    expect(land).toBeLessThan(10)
    // The shortest way round is 2 * hypot(15, 20) + 10 = 60 cells
    expect(length).toBeGreaterThan(59)
    expect(length).toBeLessThan(68)
  })

  test("keep the forecast's own points, and steps that cross no land", () => {
    const track = trackOf([60, 90], [80, 80], [120, 80], [140, 95])
    const plain = buildTrackBuffer([track]).positions
    const routed = buildTrackBuffer([track], peninsula).positions
    const step = FRAMES_PER_STEP * 2
    expect(routed.slice(0, step + 2)).toEqual(plain.slice(0, step + 2))
    expect(routed.slice(step * 2)).toEqual(plain.slice(step * 2))
    expect(routed.slice(step, step * 2)).not.toEqual(plain.slice(step, step * 2))
  })

  test("reach a point that is on the map's land", () => {
    const track = trackOf([80, 80], [98, 80])
    const { positions } = buildTrackBuffer([track], peninsula)
    expect(positions.every(Number.isFinite)).toBe(true)
    expect(positions.at(-2)).toBeCloseTo(Number(track.x[1]), 4)
  })

  test("stay as they were when there is no way round", () => {
    // Its ends are too far for a drifter to go round in an hour
    const wall = maskOf((c) => c >= 95 && c < 105, 800)
    const track = trackOf([80, 400], [120, 400])
    expect(drawn(buildTrackBuffer([track], wall), wall).length).toBeCloseTo(40, 0)
  })

  test("stay as they were outside the mask", () => {
    const track: Track = { x: [10, 10.1], y: [10, 10.1] }
    expect(buildTrackBuffer([track], peninsula)).toEqual(
      buildTrackBuffer([track])
    )
  })
})

describe("spreadFrames", () => {
  test("puts a frame on every corner", () => {
    const frames = spreadFrames([0, 0, 1, 0, 1, 9], 10)
    expect(frames).toHaveLength(22)
    expect(frames.slice(0, 4)).toEqual([0, 0, 1, 0])
    expect(frames.slice(-2)).toEqual([1, 9])
  })

  test("drops corners when there are more than frames", () => {
    const line = [0, 0, 1, 1, 2, 0, 3, 5, 4, 0]
    const frames = spreadFrames(line, 2)
    expect(frames).toHaveLength(6)
    expect(frames.slice(2, 4)).toEqual([3, 5])
  })
})

describe("land mask", () => {
  test("is the same after encoding and decoding", () => {
    const mask = maskOf((c, r) => (c * 7 + r * 3) % 11 < 4 || r === 5)
    expect(decodeLandMask(encodeLandMask(mask).buffer as ArrayBuffer)).toEqual(
      mask
    )
  })

  test("the published mask knows Puget Sound's land from its water", () => {
    const bytes = Uint8Array.from(readFileSync("public/data/land-mask.bin"))
    const mask = decodeLandMask(bytes.buffer)
    const at = (lng: number, lat: number) =>
      isLand(mask, Math.floor(lngToCell(lng)), Math.floor(latToCell(lat)))
    expect(at(-122.45, 47.65)).toBe(false) // Puget Sound off Seattle
    expect(at(-124.0, 46.55)).toBe(false) // Willapa Bay
    expect(at(-123.5, 47.8)).toBe(true) // the Olympic Mountains
    expect(at(-122.33, 47.61)).toBe(true) // downtown Seattle
  })
})
