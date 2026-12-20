import { describe, expect, it } from "vitest"

import {
  buildGrid,
  gridSize,
  mercatorMapping,
  pictureSize,
  sampleWater,
} from "../land/occupancy"
import { grow, placePanels, type LandGrid, type Spot } from "../land/place"

const CELL = 10

/** A grid from rows of text: `~` water, `#` a control, `.` free land */
function gridOf(picture: string[]): LandGrid {
  const rows = picture.length
  const cols = picture[0].length
  const taken = new Uint8Array(cols * rows)
  const water = new Uint8Array(cols * rows)
  picture.forEach((line, r) =>
    [...line].forEach((ch, c) => {
      if (ch !== ".") taken[r * cols + c] = 1
      if (ch === "~") water[r * cols + c] = 1
    })
  )
  return { cols, rows, cell: CELL, taken, water }
}

/** Whether a spot covers a taken cell of the grid */
function overlapsTaken(grid: LandGrid, spot: Spot) {
  for (
    let r = Math.floor(spot.y / CELL);
    r < (spot.y + spot.height) / CELL;
    r++
  )
    for (
      let c = Math.floor(spot.x / CELL);
      c < (spot.x + spot.width) / CELL;
      c++
    )
      if (grid.taken[r * grid.cols + c]) return true
  return false
}

const overlap = (a: Spot, b: Spot) =>
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height

describe("placePanels", () => {
  // Sea on the left, land on the right, as on the outer-coast maps
  const coast = gridOf([
    "~~~~~~......",
    "~~~~~~......",
    "~~~~~.......",
    "~~~~~.......",
    "~~~~~~......",
    "~~~~~~~.....",
  ])

  it("puts a panel on the land, clear of the water", () => {
    const spot = placePanels(coast, [
      { id: "a", sizes: [{ width: 30, height: 20 }] },
    ]).get("a")
    expect(spot).toBeTruthy()
    expect(overlapsTaken(coast, spot!)).toBe(false)
    // nearest the top right corner
    expect(spot).toMatchObject({ x: 90, y: 0 })
  })

  it("gives null to a panel there is no land for", () => {
    const placed = placePanels(coast, [
      { id: "a", sizes: [{ width: 80, height: 20 }] },
    ])
    expect(placed.get("a")).toBeNull()
    const allSea = gridOf(["~~~~", "~~~~"])
    expect(
      placePanels(allSea, [
        { id: "a", sizes: [{ width: 10, height: 10 }] },
      ]).get("a")
    ).toBeNull()
  })

  it("keeps panels apart, the first having the pick", () => {
    const placed = placePanels(coast, [
      { id: "a", sizes: [{ width: 30, height: 20 }] },
      { id: "b", sizes: [{ width: 30, height: 20 }] },
    ])
    const a = placed.get("a")!
    const b = placed.get("b")!
    expect(a).toMatchObject({ x: 90, y: 0 })
    expect(b).toBeTruthy()
    expect(overlap(a, b)).toBe(false)
    expect(overlapsTaken(coast, b)).toBe(false)
    // under the first, their right edges in line
    expect(b).toMatchObject({ x: 90, y: 30 })
  })

  it("holds a panel's corner when only its size changes", () => {
    const before: Spot = { x: 80, y: 10, width: 30, height: 20, size: 0 }
    const taller = placePanels(
      coast,
      [{ id: "a", sizes: [{ width: 30, height: 30 }] }],
      new Map([["a", before]])
    ).get("a")
    expect(taller).toMatchObject({ x: 80, y: 10, height: 30 })
  })

  it("places what fits when an earlier panel does not", () => {
    const placed = placePanels(coast, [
      { id: "big", sizes: [{ width: 200, height: 20 }] },
      { id: "small", sizes: [{ width: 20, height: 20 }] },
    ])
    expect(placed.get("big")).toBeNull()
    expect(placed.get("small")).toBeTruthy()
  })

  it("leaves a panel where it was while that is still land", () => {
    const before: Spot = { x: 70, y: 30, width: 30, height: 20, size: 0 }
    const placed = placePanels(
      coast,
      [{ id: "a", sizes: [{ width: 30, height: 20 }] }],
      new Map([["a", before]])
    )
    expect(placed.get("a")).toEqual(before)
  })

  it("moves a panel the water has come under to the nearest land", () => {
    // was over what is now sea, at the left
    const before: Spot = { x: 20, y: 20, width: 30, height: 20, size: 0 }
    const spot = placePanels(
      coast,
      [{ id: "a", sizes: [{ width: 30, height: 20 }] }],
      new Map([["a", before]])
    ).get("a")!
    expect(overlapsTaken(coast, spot)).toBe(false)
    // the nearest free box, not the far corner
    expect(spot.x).toBeLessThan(90)
  })

  it("stays off the shore when there is room, and uses it when there is not", () => {
    const strait = gridOf(["~~......~~", "~~......~~", "~~......~~"])
    const roomy = placePanels(strait, [
      { id: "a", sizes: [{ width: 20, height: 10 }] },
    ]).get("a")!
    // a cell clear of the water on its right
    expect(roomy).toMatchObject({ x: 50, y: 0 })
    const tight = placePanels(strait, [
      { id: "a", sizes: [{ width: 60, height: 30 }] },
    ]).get("a")
    expect(tight).toMatchObject({ x: 20, y: 0 })
  })

  it("falls back to a panel's smaller size when the first does not fit", () => {
    const spot = placePanels(coast, [
      {
        id: "a",
        sizes: [
          { width: 80, height: 20 },
          { width: 40, height: 30 },
        ],
      },
    ]).get("a")
    expect(spot).toMatchObject({ width: 40, height: 30, size: 1 })
    expect(overlapsTaken(coast, spot!)).toBe(false)
  })

  it("keeps off the map's controls", () => {
    const withButtons = gridOf(["##........", "##........", ".........."])
    const spot = placePanels(withButtons, [
      { id: "a", sizes: [{ width: 100, height: 10 }] },
    ]).get("a")
    expect(spot).toMatchObject({ x: 0, y: 20 })
  })
})

describe("grow", () => {
  it("widens the water by whole cells", () => {
    const bits = Uint8Array.from([0, 0, 1, 0, 0])
    expect(Array.from(grow(bits, 5, 1, 1))).toEqual([0, 1, 1, 1, 0])
    expect(grow(bits, 5, 1, 0)).toBe(bits)
  })
})

describe("buildGrid", () => {
  it("takes the water, the edges and the controls", () => {
    const { cols, rows } = gridSize(120, 60, 12)
    expect({ cols, rows }).toEqual({ cols: 10, rows: 5 })
    const water = new Uint8Array(cols * rows)
    water[2 * cols + 4] = 1
    const grid = buildGrid({
      width: 120,
      height: 60,
      water,
      blocked: [{ x: 80, y: 30, width: 10, height: 10 }],
      cell: 12,
    })
    const at = (c: number, r: number) => grid.taken[r * cols + c]
    expect(at(4, 2)).toBe(1) // water
    expect(at(0, 2)).toBe(1) // left edge
    expect(at(9, 2)).toBe(1) // right edge
    expect(at(3, 0)).toBe(1) // top edge
    expect(at(3, 4)).toBe(1) // bottom edge
    expect(at(7, 2)).toBe(1) // the control, with its margin
    expect(at(2, 2)).toBe(0) // open land
    expect(grid.water[2 * cols + 4]).toBe(1)
    expect(grid.water[0]).toBe(0)
  })
})

describe("mercatorMapping", () => {
  it("puts the corners of the bounds at the corners of the picture", () => {
    const { x, y } = mercatorMapping([-125, 46, -122, 49], 300, 200)
    expect(x(-125)).toBeCloseTo(0)
    expect(x(-122)).toBeCloseTo(300)
    expect(y(49)).toBeCloseTo(0)
    expect(y(46)).toBeCloseTo(200)
    // Mercator: the middle latitude is below the middle of the picture
    expect(y(47.5)).toBeGreaterThan(100)
  })
})

describe("pictureSize", () => {
  it("is a sixth of the map's size, and never huge", () => {
    // 360 degrees are 512 px at zoom 0
    const small = pictureSize([-125, 46, -122, 49], 8)
    expect(small.width).toBe(Math.ceil(((3 / 360) * 512 * 2 ** 8) / 6))
    const large = pictureSize([-129, 44, -118, 52], 14)
    expect(Math.max(large.width, large.height)).toBeLessThanOrEqual(1536)
  })
})

describe("sampleWater", () => {
  // A 4 x 2 picture with water in its right half
  const picture = Uint8Array.from([0, 0, 1, 1, 0, 0, 1, 1])

  /** The corners of a cols x rows grid laid over the picture by `place` */
  const latticeOf = (
    cols: number,
    rows: number,
    place: (c: number, r: number) => [number, number]
  ) => {
    const lattice = new Float32Array(2 * (cols + 1) * (rows + 1))
    for (let r = 0, i = 0; r <= rows; r++)
      for (let c = 0; c <= cols; c++, i += 2)
        [lattice[i], lattice[i + 1]] = place(c, r)
    return lattice
  }

  it("marks the cells whose ground is water", () => {
    // each cell covers a little less than one pixel of the picture
    const lattice = latticeOf(4, 2, (c, r) => [c * 0.99, r * 0.99])
    expect(Array.from(sampleWater(picture, 4, 2, lattice, 4, 2))).toEqual([
      0, 0, 1, 1, 0, 0, 1, 1,
    ])
  })

  it("finds water anywhere in a cell that covers a lot of ground", () => {
    // one cell over the whole picture, as far cells are on a tilted map
    const lattice = latticeOf(1, 1, (c, r) => [c * 3.99, r * 1.99])
    expect(Array.from(sampleWater(picture, 4, 2, lattice, 1, 1))).toEqual([1])
  })

  it("counts ground that cannot be found as not land", () => {
    const lattice = latticeOf(1, 1, () => [NaN, NaN])
    expect(Array.from(sampleWater(picture, 4, 2, lattice, 1, 1))).toEqual([1])
  })
})
