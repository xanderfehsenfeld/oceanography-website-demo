import type { Meta, StoryObj } from "@storybook/nextjs-vite"
import { fn } from "storybook/test"

import DrifterMap from "@/components/map/deck/drifter-map"
import { TrackBuffer } from "@/app/interactive/fetchData"

import samplePoints from "./sample-points.json"

/** The sample is one GeoJSON FeatureCollection per frame */
interface SampleFrame {
  features: { geometry: { coordinates: unknown[] } }[]
}

const toTracks = (frames: SampleFrame[]): TrackBuffer => {
  const frameCount = frames.length
  const drifterCount = frameCount ? frames[0].features.length : 0
  const positions = new Float32Array(drifterCount * frameCount * 2)
  frames.forEach(({ features }, f) =>
    features.forEach(({ geometry: { coordinates: [lng, lat] } }, d) => {
      positions[(d * frameCount + f) * 2] = Number(lng)
      positions[(d * frameCount + f) * 2 + 1] = Number(lat)
    })
  )
  return { frameCount, drifterCount, positions }
}

const sampleTracks = toTracks(samplePoints as SampleFrame[])

const initialZoomLevel = 12
const initialLat = 46.48
const initialLong = -124.1

// More on how to set up stories at: https://storybook.js.org/docs/writing-stories#default-export
const meta = {
  title: "Components/MapView",
  component: DrifterMap,

  parameters: {},
  // This component will have an automatically generated Autodocs entry: https://storybook.js.org/docs/writing-docs/autodocs
  tags: ["autodocs"],

  // Use `fn` to spy on the onClick arg, which will appear in the actions panel once invoked: https://storybook.js.org/docs/essentials/actions#story-args
  args: {
    zoom: initialZoomLevel,
    initialLat,
    initialLong,

    // showAllLines
  },
} satisfies Meta<typeof DrifterMap>

export default meta
type Story = StoryObj<typeof meta>

export const MapViewComponent: Story = {
  args: {
    zoom: initialZoomLevel,
    tracks: sampleTracks,
    initialLat,
    initialLong,
  },
}

export const ShowLines: Story = {
  args: {
    zoom: initialZoomLevel,
    showAllLines: true,
    tracks: sampleTracks,
    initialLat,
    initialLong,
  },
}

const singleDrifterData: TrackBuffer = {
  frameCount: 1,
  drifterCount: 1,
  positions: Float32Array.of(initialLong, initialLat),
}

export const Drifter: Story = {
  args: {
    zoom: initialZoomLevel,
    tracks: singleDrifterData,
    initialLat,
    initialLong,
  },
}
