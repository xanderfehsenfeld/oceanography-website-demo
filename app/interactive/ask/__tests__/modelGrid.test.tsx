import { render, screen } from "@testing-library/react"
import { expect, test } from "vitest"

import { buildGrid } from "@/lib/ocean/grid"
import { hold } from "@/lib/ocean/held"
import {
  decodeRegions,
  encodeRegions,
  latToCell,
  lngToCell,
} from "@/lib/places/regions"

import { gridCellsIn, withGridIn } from "../gridCells"
import type { Scene } from "../scenes"
import { modelGridLayers, SceneLegend } from "../SceneView"
import type { SeaFloor } from "../seaFloor"
import type { useScene } from "../useScene"
import type { OceanWaters, Water } from "../waters"

const water = (id: string, name: string): Water => ({ id, name, cells: 1 })
const canal = water("a", "Hood Canal")
const bay = water("b", "Dabob Bay")
const cove = water("c", "Tiny Cove")

const [south, north, west, east] = [47, 47.01, -123, -122.99]
const seaFloor: SeaFloor = {
  grid: buildGrid({ lat: [south, north], lon: [west, east] } as never),
  // Land in the north-east
  depths: hold(new Float32Array([10, 20, 30, NaN])),
}
/** The canal in the south, the bay in the north; the cove has no cell */
const waters = (() => {
  const col0 = Math.floor(lngToCell(west)) - 5
  const row0 = Math.floor(latToCell(north)) - 5
  const cols = Math.floor(lngToCell(east)) - col0 + 6
  const rows = Math.floor(latToCell(south)) - row0 + 6
  const cells = new Uint16Array(cols * rows).fill(1)
  cells.fill(2, 0, cols * Math.floor(rows / 2))
  const header = { col0, row0, cols, rows, regions: [canal, bay, cove] }
  const file = encodeRegions(header as never, cells)
  const ring = [
    [west, south],
    [west + 0.001, south],
    [west, south + 0.001],
  ]
  return {
    grid: decodeRegions(file.buffer as ArrayBuffer),
    shapes: [{ water: cove, polygon: [ring] }],
  } as unknown as OceanWaters
})()

const scene = {
  layer: "grid",
  water: "Hood Canal",
  waters: ["a"],
  cells: { count: 1200, across: [310, 540] },
} as unknown as Scene
const stageOf = ({ waters: ids }: Scene) =>
  ({
    seaFloor,
    gridCells: gridCellsIn(seaFloor, waters, ids),
  }) as unknown as ReturnType<typeof useScene>
const everywhere = { ...scene, water: "Everywhere", waters: [] }

const drawn = (
  scene: Scene,
  zoom: number,
  hasFloor = true,
  stage = stageOf(scene)
) =>
  modelGridLayers(scene, stage, false, zoom, hasFloor) as {
    id: string
    props: { data: unknown[] }
  }[]
const shownIn = (...ids: string[]) => [
  ...gridCellsIn(seaFloor, waters, ids).shown.array,
]

test("only a scene about the grid has its lines", () => {
  expect(drawn({ ...scene, layer: "depth" }, 12)).toEqual([])
  const stage = stageOf(everywhere)
  const [close, ...others] = drawn(everywhere, 12, true, stage)
  expect(others).toEqual([])
  expect(close.props.data).toHaveLength(6)
  // The same list at the next frame, and fewer lines from further away
  expect(drawn(everywhere, 12.1, true, stage)[0].props.data).toBe(
    close.props.data
  )
  expect(drawn(everywhere, 7, true, stage)[0].props.data.length).toBeLessThan(6)
})

test("the grid is only in the waters of its scene", () => {
  expect(shownIn()).toEqual([1, 1, 1, 0])
  expect(shownIn("a")).toEqual([1, 1, 0, 0])
  expect(shownIn("a", "b")).toEqual([1, 1, 1, 0])
  // Too small for a cell: those round it
  expect(shownIn("c")).toEqual([1, 1, 0, 0])
  expect(gridCellsIn(seaFloor, waters, ["c"]).size.across).toBeNull()
})

test("its edge is a cross-section, if the map has a floor", () => {
  const ids = (hasFloor: boolean) =>
    drawn(scene, 12, hasFloor).map(({ id }) => id)
  expect(ids(true)).toEqual([
    "scene-grid-layers",
    "scene-grid-posts",
    "scene-grid",
  ])
  expect(ids(false)).toEqual(["scene-grid"])
})

test("waters that are picked are added to the scene", () => {
  expect(withGridIn(scene, [canal])).toBe(scene)
  expect(withGridIn(scene, [canal, bay])).toMatchObject({
    water: "Hood Canal and Dabob Bay",
    waters: ["a", "b"],
    cells: undefined,
  })
  // All of the grid gives way to that of what is picked
  expect(withGridIn(everywhere, [bay])).toMatchObject({
    water: "Dabob Bay",
    waters: ["b"],
  })
})

test("the legend says how large the cells are", () => {
  const stage = stageOf(scene)
  const { rerender } = render(<SceneLegend scene={scene} stage={stage} />)
  expect(screen.getByText(/1,200 cells, .* across/)).toBeTruthy()
  // Counted here when waters are added
  rerender(<SceneLegend scene={withGridIn(scene, [bay])} stage={stage} />)
  expect(screen.getByText(/^2 cells, .* across/)).toBeTruthy()
  const none = { ...scene, cells: { count: 0, across: null } }
  rerender(<SceneLegend scene={none} stage={stage} />)
  expect(screen.getByText(/no cell is in this water/)).toBeTruthy()
})
