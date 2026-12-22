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
    // under the first, their right edges in line, one gap (8 px) apart
    expect(b).toMatchObject({ x: 90, y: 28 })
  })

  it("lines up the right edges of panels of different widths", () => {
    const land = gridOf(Array.from({ length: 9 }, () => ".........."))
    const placed = placePanels(land, [
      { id: "a", sizes: [{ width: 43, height: 21 }] },
      { id: "b", sizes: [{ width: 60, height: 15 }] },
      { id: "c", sizes: [{ width: 25, height: 21 }] },
    ])
    const spots = [...placed.values()].map((s) => s!)
    expect(spots.map((s) => s.x + s.width)).toEqual([100, 100, 100])
    // and the gaps between them are the same
    expect(spots.map((s) => s.y)).toEqual([0, 29, 52])
  })

  it("starts a second column when the first is full", () => {
    const land = gridOf(Array.from({ length: 5 }, () => ".........."))
    const placed = placePanels(land, [
      { id: "a", sizes: [{ width: 40, height: 40 }] },
      { id: "b", sizes: [{ width: 40, height: 40 }] },
    ])
    // one gap (8 px) to the left
    expect(placed.get("b")).toMatchObject({ x: 12, y: 0 })
  })

  it("puts panels in one column rather than side by side", () => {
    // Land all down the left, and only a short strip at the top right
    const land = gridOf([
      "............",
      "............",
      "............",
      ".........~~~",
      ".........~~~",
      ".........~~~",
    ])
    const placed = placePanels(land, [
      { id: "a", sizes: [{ width: 30, height: 20 }] },
      { id: "b", sizes: [{ width: 30, height: 20 }] },
    ])
    expect(placed.get("a")).toMatchObject({ x: 60, y: 0 })
    expect(placed.get("b")).toMatchObject({ x: 60, y: 28 })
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

  it("moves a panel the water has come under back to the column", () => {
    // was over what is now sea, at the left
    const before: Spot = { x: 20, y: 20, width: 30, height: 20, size: 0 }
    const spot = placePanels(
      coast,
      [{ id: "a", sizes: [{ width: 30, height: 20 }] }],
      new Map([["a", before]])
    ).get("a")!
    expect(spot).toMatchObject({ x: 90, y: 0 })
  })

  it("tidies up when a panel is far out of line", () => {
    const land = gridOf(Array.from({ length: 5 }, () => ".".repeat(20)))
    const before: Spot = { x: 0, y: 0, width: 30, height: 20, size: 0 }
    const spot = placePanels(
      land,
      [{ id: "a", sizes: [{ width: 30, height: 20 }] }],
      new Map([["a", before]])
    ).get("a")!
    expect(spot).toMatchObject({ x: 170, y: 0 })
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

describe("placePanels by importance", () => {
  // 110 x 60 px of land: three 30 px panels side by side, with gaps
  const land = gridOf(Array.from({ length: 6 }, () => "..........."))
  const panel = (id: string, priority: number, width = 30, height = 60) => ({
    id,
    priority,
    sizes: [{ width, height }],
  })

  it("gives the pick to the most important, whatever the order given", () => {
    const placed = placePanels(land, [
      panel("matrix", 5),
      panel("about", 4),
      panel("table", 3),
      panel("legend", 1),
    ])
    expect(placed.get("legend")).toMatchObject({ x: 80, y: 0 })
    expect(placed.get("table")).toBeTruthy()
    expect(placed.get("matrix")).toBeNull()
  })

  it("puts a new panel in the column by its importance", () => {
    const tall = gridOf(Array.from({ length: 16 }, () => "...."))
    const before = placePanels(tall, [panel("table", 3)])
    const after = placePanels(
      tall,
      [panel("pins", 2), panel("table", 3)],
      before
    )
    expect(after.get("pins")).toMatchObject({ x: 10, y: 0 })
    expect(after.get("table")).toMatchObject({ x: 10, y: 68 })
  })

  it("lets a new panel displace a less important one when there is not", () => {
    const small = gridOf(Array.from({ length: 6 }, () => "...."))
    const before = placePanels(small, [panel("table", 3)])
    expect(before.get("table")).toBeTruthy()
    const after = placePanels(
      small,
      [panel("pins", 2), panel("table", 3)],
      before
    )
    expect(after.get("pins")).toBeTruthy()
    expect(after.get("table")).toBeNull()
  })

  it("does not displace a more important one", () => {
    const small = gridOf(Array.from({ length: 6 }, () => "...."))
    const before = placePanels(small, [panel("table", 3)])
    const after = placePanels(
      small,
      [panel("matrix", 5), panel("table", 3)],
      before
    )
    expect(after.get("table")).toEqual(before.get("table"))
    expect(after.get("matrix")).toBeNull()
  })

  it("covers no more of the land than the budget", () => {
    const requests = [panel("a", 2), panel("b", 3), panel("c", 4)]
    const all = placePanels(land, requests)
    expect([...all.values()].filter(Boolean)).toHaveLength(3)
    const half = placePanels(land, requests, undefined, { budget: 0.4 })
    expect(half.get("a")).toBeTruthy()
    expect(half.get("b")).toBeNull()
    expect(half.get("c")).toBeNull()
  })

  it("holds neither the first rank nor a panel asked for to the budget", () => {
    const placed = placePanels(
      land,
      [panel("legend", 1), { ...panel("matrix", 5), asked: true }],
      undefined,
      { budget: 0.01 }
    )
    expect(placed.get("legend")).toBeTruthy()
    expect(placed.get("matrix")).toBeTruthy()
  })
})

describe("placePanels for a panel that is always shown", () => {
  // Water everywhere but a strip of land on the left, and less water at the
  // top right, where a sandbar is
  const sea = gridOf([
    "..~~~~~~~...",
    "..~~~~~~~...",
    "..~~~~~~~~~~",
    "..~~~~~~~~~~",
    "..~~~~~~~~~~",
    "..~~~~~~~~~~",
  ])

  it("puts it over the water where it hides the least, toward the top right", () => {
    const spot = placePanels(sea, [
      { id: "a", always: true, sizes: [{ width: 40, height: 20 }] },
    ]).get("a")
    expect(spot).toMatchObject({ x: 80, y: 0, over: true })
    // with no such place, on the right rather than the left
    const allSea = gridOf(["~~~~~~", "~~~~~~", "~~~~~~"])
    expect(
      placePanels(allSea, [
        { id: "a", always: true, sizes: [{ width: 20, height: 20 }] },
      ]).get("a")
    ).toMatchObject({ x: 40, y: 0 })
  })

  it("still prefers free land", () => {
    const spot = placePanels(sea, [
      { id: "a", always: true, sizes: [{ width: 20, height: 20 }] },
    ]).get("a")
    expect(spot).toMatchObject({ x: 100, y: 0 })
    expect(spot!.over).toBeUndefined()
  })

  it("never covers the map's controls", () => {
    const blocked = gridOf(["~~~~~#", "~~~~~#", "~~~~~#"])
    const spot = placePanels(blocked, [
      { id: "a", always: true, sizes: [{ width: 20, height: 20 }] },
    ]).get("a")
    expect(spot).toMatchObject({ x: 30, y: 0 })
  })

  it("stays where it was when that is about as good, even grown", () => {
    const allSea = gridOf(Array.from({ length: 6 }, () => "~~~~~~~~~~"))
    const before: Spot = {
      x: 40,
      y: 10,
      width: 30,
      height: 20,
      size: 0,
      over: true,
    }
    const spot = placePanels(
      allSea,
      [{ id: "a", always: true, sizes: [{ width: 30, height: 30 }] }],
      new Map([["a", before]])
    ).get("a")
    expect(spot).toMatchObject({ x: 40, y: 10, height: 30 })
  })

  it("keeps clear of the panels at home on the map", () => {
    const allSea = gridOf(Array.from({ length: 6 }, () => "~~~~~~~~~~"))
    const placed = placePanels(
      allSea,
      [
        // in the home column: no land for it
        { id: "legend", sizes: [], home: { width: 80, height: 30 } },
        { id: "a", always: true, sizes: [{ width: 30, height: 20 }] },
      ],
      undefined,
      { home: { x: 0, y: 0, gap: 8 } }
    )
    expect(placed.get("legend")).toBeNull()
    // under it, the top right being taken
    expect(placed.get("a")).toMatchObject({ x: 70, y: 40 })
  })

  it("covers as little of another panel as it can, when it must", () => {
    const allSea = gridOf(Array.from({ length: 6 }, () => "~~~~~~~~~~"))
    const spot = placePanels(
      allSea,
      [
        { id: "legend", sizes: [], home: { width: 80, height: 50 } },
        { id: "a", always: true, sizes: [{ width: 60, height: 40 }] },
      ],
      undefined,
      { home: { x: 0, y: 0, gap: 8 } }
    ).get("a")
    // as low as it goes, under the least of the legend
    expect(spot).toMatchObject({ x: 40, y: 20, over: true })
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
