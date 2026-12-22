import { render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, test, vi } from "vitest"

import { EMPTY_TRACKS, fetchData } from "@/app/interactive/fetchData"

import DrifterTracks from "../DrifterTracks"

vi.mock(import("@/app/interactive/fetchData"), async (importOriginal) => ({
  ...(await importOriginal()),
  fetchData: vi.fn(),
}))

beforeEach(() => {
  vi.mocked(fetchData).mockReturnValue(
    Promise.resolve({ times: ["time"], moments: [0], tracks: EMPTY_TRACKS })
  )
})

describe("DrifterTracks", () => {
  render(
    <DrifterTracks
      dataFilenames={{ tracks: "PS_tracks.json", times: "PS_times.json" }}
      initialLat={48}
      initialLong={-123}
      initialZoomLevel={8}
      about={{ title: "Tracks", summary: "Where drifters go" }}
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
