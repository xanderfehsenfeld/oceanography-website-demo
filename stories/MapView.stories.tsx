import type { Meta, StoryObj } from "@storybook/nextjs-vite"
import { fn } from "storybook/test"

import "@radix-ui/themes/styles.css"

import DrifterMap from "@/components/map/deck/drifter-map"
import { IPoints } from "@/app/interactive/fetchData"

import points from "./sample-points.json"

const typedPoints = points as unknown as IPoints[]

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
    allPoints: typedPoints,
    initialLat,
    initialLong,
  },
}

export const ShowLines: Story = {
  args: {
    zoom: initialZoomLevel,
    showAllLines: true,
    allPoints: typedPoints,
    initialLat,
    initialLong,
  },
}

const singleDrifterData: IPoints[] = [
  {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {
          latitude: initialLat,
          longitude: initialLong,
          id: "0",
        },
        geometry: {
          type: "Point",
          coordinates: [initialLong, initialLat],
        },
      },
    ],
  },
]

export const Drifter: Story = {
  args: {
    zoom: initialZoomLevel,
    allPoints: singleDrifterData,
    initialLat,
    initialLong,
  },
}
