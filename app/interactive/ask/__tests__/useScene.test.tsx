import { act, renderHook, waitFor } from "@testing-library/react"
import { SWRConfig } from "swr"
import { beforeEach, expect, test, vi } from "vitest"

import * as forecast from "@/lib/ocean/forecast"
import { buildGrid, type OceanGrid } from "@/lib/ocean/grid"
import { regionAt } from "@/lib/places/regions"

import { WHOLE_REGION, type Scene } from "../scenes"
import { fetchSeaFloor } from "../seaFloor"
import { loadSmoothDrifters } from "../smoothDrifters"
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
  loadSmoothDrifters: vi.fn(() => new Promise(() => undefined)),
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

test("drifters that all come in later start with the first of them", async () => {
  // East of -122 is the bay: one comes in after 6 hours, the other after 9
  vi.mocked(regionAt).mockImplementation((_, lng) =>
    lng > -122 ? { id: "a", name: "Bay" } : null
  )
  const HOUR = 3_600_000
  const start = Date.parse(START)
  const hours = [...Array(25).keys()]
  const comingInAt = (at: number) =>
    Float32Array.from(hours, (hour) => -122 + (hour - at + 0.5) * 0.001)
  vi.mocked(loadSmoothDrifters).mockResolvedValue({
    times: hours.map((hour) => start + hour * HOUR),
    lon: [comingInAt(6), comingInAt(9)],
    lat: [6, 9].map(() => new Float32Array(25).fill(47.5)),
    perHour: 1,
  })
  const waters = {
    grid: {},
    shapes: [
      {
        water: { id: "a", name: "Bay", cells: 1 },
        polygon: [
          [
            [-122, 47],
            [-121.9, 48],
          ],
        ],
      },
    ],
  } as unknown as OceanWaters
  const result = show(
    {
      layer: "drifters",
      water: "Bay",
      waters: ["a"],
      from: START,
      to: "2026-12-25T00:00:00Z",
    },
    waters
  )
  const starts = () => result.current.drifts?.map(({ hours }) => hours[0])
  await waitFor(() => expect(starts()).toEqual([0, 3]))
  expect(result.current).toMatchObject({
    from: start + 6 * HOUR,
    span: 18,
    comeLater: true,
  })

  // Only the end is moved: the one that comes later is still there
  act(() => result.current.setHours(start + 6 * HOUR, start + 20 * HOUR))
  expect(starts()).toEqual([0, 3])
  expect(result.current).toMatchObject({ from: start + 6 * HOUR, span: 14 })

  // From when one is there already it is as asked
  act(() => result.current.setHours(start + 8 * HOUR, start + 20 * HOUR))
  expect(starts()).toEqual([0])
  expect(result.current).toMatchObject({
    from: start + 8 * HOUR,
    comeLater: false,
  })
})

test("drifters released after the hours asked for begin start with their release", async () => {
  vi.mocked(regionAt).mockReturnValue({ id: "a", name: "Bay" })
  const HOUR = 3_600_000
  const release = Date.parse(START) + 24 * HOUR
  vi.mocked(loadSmoothDrifters).mockResolvedValue({
    times: [0, 1, 2, 3, 4].map((hour) => release + hour * HOUR),
    lon: [new Float32Array(5).fill(-122)],
    lat: [new Float32Array(5).fill(47.5)],
    perHour: 1,
  })
  const result = show(
    { layer: "drifters", from: START, to: "2026-12-25T04:00:00Z" },
    { grid: {}, shapes: [] } as unknown as OceanWaters
  )
  await waitFor(() => expect(result.current.drifts).toHaveLength(1))
  // They are there from then on, and do not come in from elsewhere
  expect(result.current).toMatchObject({
    from: release,
    span: 4,
    comeLater: false,
  })
})
