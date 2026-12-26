import { render, screen } from "@testing-library/react"
import { expect, test } from "vitest"

import { buildGrid } from "@/lib/ocean/grid"
import { hold } from "@/lib/ocean/held"

import type { Scene } from "../scenes"
import { modelGridLayers, SceneLegend } from "../SceneView"
import type { useScene } from "../useScene"

const scene = {
  layer: "grid",
  water: "Hood Canal",
  cells: { count: 1200, across: [310, 540] },
} as unknown as Scene
const stage = {
  seaFloor: {
    grid: buildGrid({ lat: [47, 47.01], lon: [-123, -122.99] } as never),
    // Land in the north-east
    depths: hold(new Float32Array([10, 20, 30, NaN])),
  },
} as unknown as ReturnType<typeof useScene>

const drawn = (scene: Scene, zoom: number) =>
  modelGridLayers(scene, stage, false, zoom) as { props: { data: unknown[] } }[]

test("only a scene about the grid has its lines", () => {
  expect(drawn({ ...scene, layer: "depth" }, 12)).toEqual([])
  const [close] = drawn(scene, 12)
  expect(close.props.data).toHaveLength(6)
  // The same list at the next frame, and fewer lines from further away
  expect(drawn(scene, 12.1)[0].props.data).toBe(close.props.data)
  expect(drawn(scene, 7)[0].props.data.length).toBeLessThan(6)
})

test("the legend says how large the cells are", () => {
  const { rerender } = render(<SceneLegend scene={scene} stage={stage} />)
  expect(screen.getByText(/1,200 cells, .* across/)).toBeTruthy()
  const none = { ...scene, cells: { count: 0, across: null } }
  rerender(<SceneLegend scene={none} stage={stage} />)
  expect(screen.getByText(/no cell is in this water/)).toBeTruthy()
})
