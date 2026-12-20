import { render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, test, vi } from "vitest"

import { fetchData, fetchPoints, fetchTimes } from "@/app/interactive/fetchData"

import DrifterTracks from "../DrifterTracks"

vi.mock(import("@/app/interactive/fetchData"), () => ({
  fetchPoints: vi.fn(),
  fetchTimes: vi.fn(),
  fetchData: vi.fn(),
}))

beforeEach(() => {
  vi.mocked(fetchPoints).mockReturnValue(
    Promise.resolve([{ type: "FeatureCollection", features: [] }])
  )
  vi.mocked(fetchTimes).mockReturnValue(Promise.resolve(["time"]))

  vi.mocked(fetchData).mockReturnValue(
    Promise.resolve({
      times: ["time"],
      points: [{ type: "FeatureCollection", features: [] }],
    })
  )
})

describe("DrifterTracks", () => {
  render(
    <DrifterTracks
      dataFilenames={{ tracks: "PS_tracks.json", times: "PS_times.json" }}
      initialLat={48}
      initialLong={-123}
      initialZoomLevel={8}
    >
      test
    </DrifterTracks>
  )
  test("renders children", () => {
    expect(screen.getByText("test")).toBeDefined()
  })

  test("fetches the files it was given", () => {
    expect(fetchData).toHaveBeenCalledWith("PS_tracks.json", "PS_times.json")
  })
})
