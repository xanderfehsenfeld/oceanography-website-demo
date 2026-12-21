import { describe, expect, it } from "vitest"

import { fitLabels, meshValues, sectionMesh } from "../section-plot"

describe("section mesh", () => {
  // two stations, two layers: 100 m and 20 m of water
  const km = [0, 3]
  const seabed = [100, 20]
  const depths = [75, 25, 15, 5]

  it("puts each station's own layers between its sea floor and the surface", () => {
    const { positions, indices } = sectionMesh(km, seabed, depths, 2)
    expect(Array.from(positions)).toEqual([
      // station 0: sea floor, the two layers, surface
      0, 100, 0, 75, 0, 25, 0, 0,
      // station 1
      3, 20, 3, 15, 3, 5, 3, 0,
    ])
    // three quads between the stations, two triangles each
    expect(indices.length).toBe(3 * 6)
    expect(Array.from(indices.subarray(0, 6))).toEqual([0, 4, 1, 1, 4, 5])
    expect(Math.max(...indices)).toBe(7)
  })

  it("repeats the bottom and top layers' values on the sea floor and the surface", () => {
    expect(Array.from(meshValues([1, 2, 3, 4], 2, 2))).toEqual([
      1, 1, 2, 2, 3, 3, 4, 4,
    ])
  })
})

describe("place names", () => {
  const x = (km: number) => km * 2 // 200 px for 100 km

  it("keeps both ends and drops names that would overlap", () => {
    const labels = fitLabels(
      [
        { name: "Ocean end", km: 0 },
        { name: "Too close", km: 5 },
        { name: "Middle", km: 50 },
        { name: "Nearly there", km: 92 },
        { name: "Head", km: 100 },
      ],
      x,
      200
    )
    expect(labels.map((l) => l.name)).toEqual(["Ocean end", "Middle", "Head"])
    expect(labels.map((l) => l.anchor)).toEqual(["start", "middle", "end"])
    expect(labels[1].x).toBe(100)
  })

  it("copes with one name or none", () => {
    expect(fitLabels([], x, 200)).toEqual([])
    expect(fitLabels([{ name: "Only", km: 40 }], x, 200)).toHaveLength(1)
  })
})
