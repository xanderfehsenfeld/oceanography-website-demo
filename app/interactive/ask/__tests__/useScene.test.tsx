import { act, renderHook, waitFor } from "@testing-library/react"
import { SWRConfig } from "swr"
import { beforeEach, expect, test, vi } from "vitest"

import * as forecast from "@/lib/ocean/forecast"
import { buildGrid, type OceanGrid } from "@/lib/ocean/grid"
import { regionAt } from "@/lib/places/regions"

import { WHOLE_REGION, type Scene } from "../scenes"
import { fetchSeaFloor } from "../seaFloor"
import { useScene } from "../useScene"
import type { OceanWaters } from "../waters"

vi.mock("@/lib/ocean/forecast", async (original) => ({
  ...(await original<typeof forecast>()),
  fetchLatestForecast: vi.fn(),
  fetchForecastGrid: vi.fn(),
  loadFrame: vi.fn(),
  peekFrame: vi.fn(),
}))
vi.mock("@/lib/places/regions", async (original) => ({
  ...(await original<object>()),
  regionAt: vi.fn(),
}))
vi.mock("../seaFloor", () => ({ fetchSeaFloor: vi.fn() }))
vi.mock("../smoothDrifters", () => ({
  loadSmoothDrifters: () => new Promise(() => undefined),
  smoothPaths: () => new Promise(() => undefined),
}))

const START = "2026-12-24T00:00:00Z"
const HOURS = [0, 1, 2, 3]

/** The steps that cannot be had */
let missing: number[] = []

beforeEach(() => {
  const tried = new Map<number, Uint8Array | "error">()
  vi.mocked(forecast.fetchLatestForecast).mockResolvedValue({
    date: "d",
    start: START,
    variables: { salt: { encoding: { min: 0, max: 25.4, scale: "linear" } } },
    regions: {
      full: {
        series: { salt: { surface: { hours: HOURS, range: [20, 30] } } },
      },
    },
  } as unknown as forecast.ForecastManifest)
  vi.mocked(forecast.fetchForecastGrid).mockResolvedValue({
    lat: [47, 48],
    lon: [-123, -122],
    rows: 2,
    cols: 2,
  } as unknown as OceanGrid)
  vi.mocked(forecast.loadFrame).mockImplementation((_, { step }) => {
    const isMissing = missing.includes(step)
    const frame = new Uint8Array(4).fill(step)
    tried.set(step, isMissing ? "error" : frame)
    return isMissing ? Promise.reject(new Error("503")) : Promise.resolve(frame)
  })
  vi.mocked(forecast.peekFrame).mockImplementation(
    (_, { step }) => tried.get(step) ?? null
  )
})

const show = (scene: Partial<Scene>, waters: OceanWaters | null = null) => {
  const shown = {
    key: "1-1",
    id: 1,
    water: "Everywhere",
    waters: [],
    ...scene,
  } as Scene
  return renderHook(() => useScene(shown, waters), {
    wrapper: ({ children }) => (
      <SWRConfig
        value={{ provider: () => new Map(), shouldRetryOnError: false }}
      >
        {children}
      </SWRConfig>
    ),
  }).result
}

const SALT = {
  layer: "salt",
  level: "surface",
  from: START,
  to: "2026-12-24T03:00:00Z",
} as const

test("an hour that cannot be loaded is passed over", async () => {
  missing = [1]
  const result = show(SALT)
  await waitFor(() => expect(result.current.map).not.toBeNull())
  expect(result.current.error).toBeUndefined()
  result.current.setHour(1)
  // Between the hours before and after it
  await waitFor(() => expect(result.current.map?.blend).toBeCloseTo(0.5, 1))
  expect(result.current.isWaiting).toBe(false)
})

test("a scene that is gone back to is at the hour it was left at", () => {
  const scene = (key: string) =>
    ({ key, id: 1, water: "Everywhere", waters: [], ...SALT }) as Scene
  const { result, rerender } = renderHook(
    ({ key, isPointedAt }) => useScene(scene(key), null, isPointedAt),
    { initialProps: { key: "a", isPointedAt: false } }
  )
  act(() => result.current.setHour(2))
  rerender({ key: "b", isPointedAt: true })
  expect(result.current.hour).toBe(0)
  rerender({ key: "a", isPointedAt: false })
  expect(result.current).toMatchObject({ hour: 2, playing: false })
  // Picked anew it starts over
  rerender({ key: "b", isPointedAt: false })
  rerender({ key: "a", isPointedAt: false })
  expect(result.current.hour).toBe(0)
})

test("says so when none of the hours can be loaded", async () => {
  missing = HOURS
  const result = show(SALT)
  await waitFor(() => expect(result.current.error).toBeTruthy())
  expect(result.current.isWaiting).toBe(false)
})

test("says so when the sea floor cannot be loaded", async () => {
  vi.mocked(fetchSeaFloor).mockRejectedValue(new Error("503"))
  const result = show({ layer: "depth" })
  await waitFor(() => expect(result.current.error).toBeTruthy())
  expect(result.current.isWaiting).toBe(false)
})

test("a scene of everywhere looks at the whole region", () => {
  missing = []
  expect(show(SALT).current.area).toBe(WHOLE_REGION)
  expect(show({ layer: "place" }).current.area).toBe(WHOLE_REGION)
})

test("a sample in a water without a name is looked at itself", () => {
  const { area } = show({ layer: "sample", points: [[47.5, -122.4]] }).current
  expect(area).toMatchObject({ lat: 47.5, lng: -122.4 })
})

test("a water without a tide of its own has it from the map's frames", async () => {
  missing = [2]
  vi.mocked(regionAt).mockReturnValue({ id: "a", name: "Bay" })
  vi.mocked(forecast.fetchLatestForecast).mockResolvedValue({
    date: "d",
    start: START,
    // Each step's frame is that step's number all over
    variables: { zeta: { encoding: { min: 0, max: 254, scale: "linear" } } },
    regions: {
      full: {
        series: { zeta: { surface: { hours: HOURS, range: [-2, 2] } } },
      },
    },
  } as unknown as forecast.ForecastManifest)
  vi.mocked(forecast.fetchForecastGrid).mockResolvedValue(
    buildGrid({ lat: [47, 48], lon: [-123, -122] } as never)
  )
  const waters = {
    grid: {},
    shapes: [
      {
        water: { id: "a", name: "Bay", cells: 1 },
        polygon: [
          [
            [-123.4, 46.6],
            [-121.6, 48.4],
          ],
        ],
      },
    ],
  } as unknown as OceanWaters
  const tide: Partial<Scene> = { layer: "tide", water: "Bay", waters: ["a"] }
  const hours = { from: "2026-12-24T01:00:00Z", to: "2026-12-24T03:00:00Z" }
  const result = show({ ...tide, ...hours }, waters)
  await waitFor(() => expect(result.current.tide).toBeDefined())
  expect(result.current.tide).toEqual({
    where: "Bay",
    start: "2026-12-24T01:00:00.000Z",
    metres: [1, null, 3],
  })
  // The same object while it plays, or the page would be drawn without end
  const { tide: before, hour } = result.current
  act(() => result.current.setHour(hour + 1))
  expect(result.current.hour).toBe(hour + 1)
  expect(result.current.tide).toBe(before)
})
