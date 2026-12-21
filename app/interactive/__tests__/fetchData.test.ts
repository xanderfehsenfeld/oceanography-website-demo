import { http, HttpResponse } from "msw"
import { setupServer } from "msw/node"
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest"

import {
  buildTrackBuffer,
  fetchData,
  positionIndex,
} from "@/app/interactive/fetchData"
import { FRAMES_PER_STEP } from "@/app/interactive/interpolate"

import sampleLiveoceanResponse from "../../mock/sampleLiveoceanResponse.json"

export const handlers = [
  http.get("/api/forecast/drifters/*", () => {
    return HttpResponse.json(sampleLiveoceanResponse)
  }),
  // The paths are drawn without a land mask when there is none
  http.get("/data/land-mask.bin", () => new HttpResponse(null, { status: 404 })),
]

export const server = setupServer(...handlers)

beforeAll(() => server.listen())
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

describe("fetchData", () => {
  test("returns one time label per frame", async () => {
    const { tracks, times } = await fetchData("PS_tracks.json", "PS_times.json")

    const steps = sampleLiveoceanResponse.drifters_forecast[0].x.length
    expect(tracks.drifterCount).toBe(
      sampleLiveoceanResponse.drifters_forecast.length
    )
    expect(tracks.frameCount).toBe((steps - 1) * FRAMES_PER_STEP + 1)
    expect(tracks.positions).toHaveLength(
      tracks.drifterCount * tracks.frameCount * 2
    )
    expect(times).toHaveLength(tracks.frameCount)
  })

  test("parses strings to numbers correctly", async () => {
    const { tracks } = await fetchData("PS_tracks.json", "PS_times.json")

    const i = positionIndex(tracks, 1, 0)
    expect(tracks.positions[i + 1]).toBeCloseTo(47.067, 4)
  })

  test("reports a failed request", async () => {
    server.use(
      http.get("/api/forecast/drifters/*", () => new HttpResponse(null, { status: 404 }))
    )
    await expect(fetchData("PS_tracks.json", "PS_times.json")).rejects.toThrow(
      "404"
    )
  })
})

describe("buildTrackBuffer", () => {
  const forecast = sampleLiveoceanResponse.drifters_forecast

  test("passes through every forecast point", () => {
    const tracks = buildTrackBuffer(forecast)
    for (const d of [0, 1, 1000, forecast.length - 1]) {
      forecast[d].x.forEach((x, step) => {
        const i = positionIndex(tracks, d, step * FRAMES_PER_STEP)
        expect(tracks.positions[i]).toBeCloseTo(Number(x), 4)
        expect(tracks.positions[i + 1]).toBeCloseTo(Number(forecast[d].y[step]), 4)
      })
    }
  })

  test("interpolates smoothly between points", () => {
    const tracks = buildTrackBuffer(forecast)
    const { positions, frameCount } = tracks
    // No frame-to-frame jump is bigger than the largest hourly step
    let maxStep = 0
    forecast[0].x.slice(1).forEach((x, i) => {
      maxStep = Math.max(maxStep, Math.abs(Number(x) - Number(forecast[0].x[i])))
    })
    for (let f = 1; f < frameCount; f++) {
      const i = positionIndex(tracks, 0, f)
      expect(Math.abs(positions[i] - positions[i - 2])).toBeLessThanOrEqual(maxStep)
    }
  })

  test("keeps tracks from overlapping, holding a short track's last point", () => {
    const tracks = buildTrackBuffer([
      { x: [0, 1, 2], y: [0, 1, 2] },
      { x: [5, 6], y: [5, 6] },
    ])
    expect(tracks.frameCount).toBe(2 * FRAMES_PER_STEP + 1)
    expect(Array.from(tracks.positions.subarray(0, 2))).toEqual([0, 0])
    const last = positionIndex(tracks, 0, tracks.frameCount - 1)
    expect(Array.from(tracks.positions.subarray(last, last + 2))).toEqual([2, 2])
    expect(tracks.positions[positionIndex(tracks, 1, 0)]).toBe(5)
    const held = positionIndex(tracks, 1, tracks.frameCount - 1)
    expect(Array.from(tracks.positions.subarray(held, held + 2))).toEqual([6, 6])
  })

  test("handles no data", () => {
    expect(buildTrackBuffer([]).frameCount).toBe(0)
  })
})
