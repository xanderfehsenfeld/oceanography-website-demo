import { act, renderHook, waitFor } from "@testing-library/react"
import { beforeEach, expect, test, vi } from "vitest"

import type { LinePoint } from "@/lib/ocean/draw-section"
import type { ForecastManifest } from "@/lib/ocean/forecast"
import type { OceanGrid } from "@/lib/ocean/grid"

import { useSection } from "../useSection"

/** The frames in memory, as lib/ocean/forecast keeps them */
const inMemory = new Set<string>()
const id = (k: { level: string; step: number }) => `${k.level}/${k.step}`

vi.mock("@/lib/ocean/forecast", async (original) => ({
  ...(await original<typeof import("@/lib/ocean/forecast")>()),
  fetchForecastDepth: vi.fn(async () => new Float32Array(4)),
  loadFrame: vi.fn(async (_manifest, key) => {
    inMemory.add(id(key))
    return new Uint8Array(4)
  }),
  peekFrame: vi.fn((_manifest, key) =>
    inMemory.has(id(key)) ? new Uint8Array(4) : null
  ),
}))

vi.mock("@/lib/ocean/draw-section", async (original) => ({
  ...(await original<typeof import("@/lib/ocean/draw-section")>()),
  // A section of its own for every line, with the same levels
  layOutSection: vi.fn(() => ({ levels: ["surface", "10"] })),
  sampleSection: vi.fn(() => new Float32Array(2)),
  sectionRange: vi.fn(() => [0, 1]),
}))

const manifest = {
  date: "2026-12-28",
  variables: { salt: { encoding: {} } },
  regions: {
    full: {
      series: {},
      sections: { levels: ["surface", "10"], hours: [0, 4, 8] },
    },
  },
} as unknown as ForecastManifest
const grid = {} as OceanGrid

beforeEach(() => inMemory.clear())

test("a line that is moved loads again the frames that left memory", async () => {
  const line = (points: LinePoint[]) => ({
    manifest,
    region: "full",
    grid,
    variable: "salt",
    points,
    fromHour: 0,
  })
  const { result, rerender } = renderHook(useSection, {
    initialProps: line([
      [47, -123],
      [48, -123],
    ]),
  })
  await waitFor(() => expect(result.current.at(6)).not.toBeNull())

  // Other frames took their place
  act(() => inMemory.clear())
  rerender(
    line([
      [47, -123],
      [48, -122.5],
    ])
  )
  expect(result.current.at(6)).toBeNull()
  await waitFor(() => expect(result.current.at(6)).not.toBeNull())
  expect(result.current.failed).toBe(false)
})
