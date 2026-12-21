import { WebMercatorViewport } from "@deck.gl/core"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"

import RegionLabels, { type MapRegion } from "../region-labels"

const REGIONS: MapRegion[] = [
  {
    id: "sound",
    label: "Puget Sound",
    value: "+1.5 °C",
    lat: 47.6,
    lng: -122.4,
  },
  { id: "strait", label: "Strait", value: "+1.6 °C", lat: 48.2, lng: -123.4 },
  { id: "far", label: "Far away", value: "+0.1 °C", lat: 20, lng: 10 },
]

const labelsAt = (zoom: number) => {
  render(
    <RegionLabels
      regions={REGIONS}
      viewport={
        new WebMercatorViewport({
          width: 800,
          height: 600,
          latitude: 47.9,
          longitude: -122.9,
          zoom,
        })
      }
    />
  )
  return screen.queryAllByRole("listitem").map((li) => li.dataset.region)
}

describe("RegionLabels", () => {
  afterEach(cleanup)

  it("labels the regions in view with their values", () => {
    expect(labelsAt(7)).toEqual(["sound", "strait"])
    expect(screen.getByText("+1.5 °C")).toBeTruthy()
  })

  it("keeps the first of two that would overlap", () => {
    expect(labelsAt(3)).toEqual(["sound"])
  })
})
