import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import { EMPTY_TRACKS, fetchData } from "@/app/interactive/fetchData"

import DrifterExplorer from "../DrifterExplorer"

vi.mock(import("@/app/interactive/fetchData"), async (importOriginal) => ({
  ...(await importOriginal()),
  fetchData: vi.fn(),
}))

// The maps need WebGL: what they are given is what is tested
const maps = vi.hoisted(() => {
  const props: Record<string, unknown>[] = []
  const map = (name: string) =>
    function MapStub(given: {
      landPanels?: { id: string; content: React.ReactNode }[]
    }) {
      props.push({ name, ...given })
      return (
        <div data-testid={name}>
          {given.landPanels?.map((panel) => (
            <div key={panel.id}>{panel.content}</div>
          ))}
        </div>
      )
    }
  return { props, map }
})
vi.mock("@/components/map/client-map-view", () => ({
  default: maps.map("tracks-map"),
  ClientMapViewLoadingSkeleton: () => null,
}))
vi.mock("next/dynamic", () => ({ default: () => maps.map("pathways-map") }))

const lastMap = () => maps.props.at(-1)!

afterEach(cleanup)

beforeEach(() => {
  maps.props.length = 0
  window.history.replaceState(null, "", "/interactive/drifters")
  vi.mocked(fetchData).mockResolvedValue({
    times: ["time"],
    moments: [0],
    tracks: EMPTY_TRACKS,
  })
})

test("opens on all the drifters of Puget Sound", async () => {
  render(<DrifterExplorer>text</DrifterExplorer>)
  await screen.findByTestId("tracks-map")
  expect(fetchData).toHaveBeenCalledWith("PS_tracks.json", "PS_times.json")
  expect(lastMap()).toMatchObject({ initialLat: 47.8, focus: null })
})

test("a link opens on its area and view", async () => {
  window.history.replaceState(null, "", "?area=willapa&view=spot")
  render(<DrifterExplorer>text</DrifterExplorer>)
  await screen.findByTestId("pathways-map")
  expect(fetchData).toHaveBeenCalledWith("wgh0_tracks.json", "wgh0_times.json")
  expect(lastMap()).toMatchObject({ initialLat: 46.6, focus: null })
})

test("picking an area fetches its drifters and flies there on the same map", async () => {
  render(<DrifterExplorer>text</DrifterExplorer>)
  fireEvent.click(await screen.findByRole("radio", { name: "Willapa 2025" }))
  await waitFor(() =>
    expect(fetchData).toHaveBeenCalledWith(
      "willapa25_tracks.json",
      "willapa25_times.json"
    )
  )
  expect(lastMap()).toMatchObject({
    name: "tracks-map",
    showAllLines: true,
    focus: { key: "custom" },
  })
})

test("the other view opens where the map was", async () => {
  render(<DrifterExplorer>text</DrifterExplorer>)
  await screen.findByTestId("tracks-map")
  const moved = { lat: 47.2, lng: -122.9, zoom: 11 }
  ;(lastMap().onCamera as (camera: typeof moved) => void)(moved)
  fireEvent.click(screen.getByRole("radio", { name: "From one spot" }))
  await screen.findByTestId("pathways-map")
  expect(lastMap()).toMatchObject({
    initialLat: 47.2,
    initialLong: -122.9,
    zoom: 11,
    focus: null,
  })
})
