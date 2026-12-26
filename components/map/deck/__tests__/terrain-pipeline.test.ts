import { seaFloorHeight, SHORE_HEIGHT_M } from "../bathymetry"
import { describe, expect, test } from "vitest"

import { Martini } from "../martini"
import {
  buildMesh,
  landHeight,
  cornerGrid,
  decodeTerrarium,
  despike,
  flattenWater,
  SEA_LEVEL_CLAMP_M,
  TERRAIN_EXAGGERATION,
  TILE_PX,
  TileJob,
  WATER_LEVEL_M,
} from "../terrain-pipeline"

const grid = (size: number, at: (x: number, y: number) => number) => {
  const h = new Float32Array(size * size)
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) h[y * size + x] = at(x, y)
  return h
}

describe("decodeTerrarium", () => {
  test("height = r * 256 + g + b / 256 - 32768", () => {
    const px = new Uint8Array([128, 0, 0, 255, 128, 100, 64, 255, 127, 255, 0, 255])
    expect(Array.from(decodeTerrarium(px))).toEqual([0, 100.25, -1])
  })
})

describe("despike", () => {
  test("removes a lone spike", () => {
    const h = grid(8, (x, y) => (x === 4 && y === 4 ? 500 : 10))
    expect(despike(h, 8, 8)[4 * 8 + 4]).toBe(10)
  })

  test("removes spikes on the tile's edge and corner", () => {
    // the first tile set has them there too; a 3x3 window that skipped the
    // border left them standing
    const h = grid(8, (x, y) => ((x === 0 && y === 3) || (x === 7 && y === 7) ? 400 : 10))
    const out = despike(h, 8, 8)
    expect(out[3 * 8]).toBe(10)
    expect(out[7 * 8 + 7]).toBe(10)
  })

  test("leaves real relief alone", () => {
    // a cliff and a ridge are not spikes: their neighbours agree with them
    const cliff = grid(8, (x) => (x < 4 ? 0 : 300))
    expect(Array.from(despike(cliff, 8, 8))).toEqual(Array.from(cliff))
    const slope = grid(8, (x, y) => x * 25 + y * 5)
    expect(Array.from(despike(slope, 8, 8))).toEqual(Array.from(slope))
  })
})

describe("flattenWater", () => {
  test("everything under the clamp becomes the water level, depths included", () => {
    const h = new Float32Array([-250, -1, 0, SEA_LEVEL_CLAMP_M - 0.25, SEA_LEVEL_CLAMP_M, 40])
    expect(flattenWater(h)).toBe(true)
    expect(Array.from(h)).toEqual([
      WATER_LEVEL_M,
      WATER_LEVEL_M,
      WATER_LEVEL_M,
      WATER_LEVEL_M,
      SEA_LEVEL_CLAMP_M,
      40,
    ])
  })

  test("says when a tile has no water (an inland tile)", () => {
    expect(flattenWater(new Float32Array([5, 80, 1200]))).toBe(false)
  })
})

describe("cornerGrid", () => {
  test("has one more sample than pixels each way, and keeps a plane a plane", () => {
    const size = 8
    const h = grid(size, (x, y) => 3 * x + 2 * y)
    const corners = cornerGrid(h, size)
    expect(corners.length).toBe((size + 1) ** 2)
    // pixel centres are at +0.5, so corner (x, y) is at pixel (x - .5, y - .5)
    for (let y = 0; y <= size; y++)
      for (let x = 0; x <= size; x++)
        expect(corners[y * (size + 1) + x]).toBeCloseTo(3 * (x - 0.5) + 2 * (y - 0.5))
  })

  test("does not overshoot at the edge of flat water", () => {
    const size = 8
    const h = grid(size, (x) => (x < 2 ? WATER_LEVEL_M : 50))
    const corners = cornerGrid(h, size)
    for (let y = 0; y <= size; y++)
      expect(corners[y * (size + 1)]).toBe(WATER_LEVEL_M)
  })
})

describe("Martini", () => {
  const size = 17
  const martini = new Martini(size)
  const triangleCount = (terrain: Float32Array, error: number, leg?: number) =>
    martini.mesh(martini.errors(terrain), error, leg).triangles.length / 3

  test("flat ground is two triangles", () => {
    expect(triangleCount(new Float32Array(size * size), 1)).toBe(2)
  })

  test("a lower allowed error gives more triangles", () => {
    const hills = grid(size, (x, y) => 20 * Math.sin(x / 2) * Math.cos(y / 3))
    const coarse = triangleCount(hills, 10)
    const fine = triangleCount(hills, 1)
    expect(fine).toBeGreaterThan(coarse)
    expect(fine).toBeLessThanOrEqual(2 * (size - 1) ** 2)
  })

  test("maxLeg bounds the triangles of flat ground", () => {
    const flat = new Float32Array(size * size)
    expect(triangleCount(flat, 1, 16)).toBe(2)
    expect(triangleCount(flat, 1, 4)).toBe(2 * 4 * 4)
  })

  test("every mesh covers the whole tile", () => {
    const hills = grid(size, (x, y) => (x * y) % 7)
    const { vertices, triangles } = martini.mesh(martini.errors(hills), 2)
    let doubleArea = 0
    for (let t = 0; t < triangles.length; t += 3) {
      const [a, b, c] = [triangles[t], triangles[t + 1], triangles[t + 2]]
      doubleArea += Math.abs(
        (vertices[b * 2] - vertices[a * 2]) * (vertices[c * 2 + 1] - vertices[a * 2 + 1]) -
          (vertices[c * 2] - vertices[a * 2]) * (vertices[b * 2 + 1] - vertices[a * 2 + 1])
      )
    }
    expect(doubleArea).toBe(2 * (size - 1) ** 2)
  })
})

describe("buildMesh", () => {
  // a zoom-11 tile's worth of web-mercator common space near Seattle
  const job: TileJob = {
    url: null,
    bounds: [81.75, 333, 82, 333.25],
    legacy: false,
    meshMaxError: 3,
  }
  const hills = () =>
    grid(TILE_PX, (x, y) => (x < 100 ? -40 : 60 + 30 * Math.sin(x / 9) * Math.cos(y / 11)))

  test("water and low ground are flat at the water level; land rises on its curve", () => {
    const mesh = buildMesh(hills(), job)
    expect(mesh.inland).toBe(false)
    expect(mesh.minZ).toBe(WATER_LEVEL_M * TERRAIN_EXAGGERATION)
    expect(mesh.maxZ).toBeGreaterThan(landHeight(60) * TERRAIN_EXAGGERATION)
    expect(mesh.maxZ).toBeLessThan(landHeight(91) * TERRAIN_EXAGGERATION)
  })

  test("positions stay inside the tile's bounds and normals point up on water", () => {
    const mesh = buildMesh(hills(), job)
    const [minX, minY, maxX, maxY] = job.bounds
    for (let i = 0; i < mesh.positions.length; i += 3) {
      expect(mesh.positions[i]).toBeGreaterThanOrEqual(minX)
      expect(mesh.positions[i]).toBeLessThanOrEqual(maxX)
      expect(mesh.positions[i + 1]).toBeGreaterThanOrEqual(minY)
      expect(mesh.positions[i + 1]).toBeLessThanOrEqual(maxY)
    }
    // the tile's north-west corner is water
    const corner = [...Array(mesh.positions.length / 3).keys()].find(
      (i) => mesh.positions[i * 3] === minX && mesh.positions[i * 3 + 1] === maxY
    )!
    expect(Array.from(mesh.normals.slice(corner * 3, corner * 3 + 3))).toEqual([-0, -0, 1])
  })

  test("land rises as steeply as the sea floor falls", () => {
    for (const metres of [10, 100, 1000])
      expect(landHeight(WATER_LEVEL_M + metres) - WATER_LEVEL_M).toBeCloseTo(
        SHORE_HEIGHT_M - seaFloorHeight(metres)
      )
  })

  test("a skirt hangs below every edge, so neighbouring tiles cannot gap", () => {
    const mesh = buildMesh(hills(), job)
    // skirt vertices repeat an edge vertex's x and y, lower
    const below = new Map<string, number[]>()
    for (let i = 0; i < mesh.positions.length; i += 3) {
      const key = `${mesh.positions[i]},${mesh.positions[i + 1]}`
      below.set(key, [...(below.get(key) ?? []), mesh.positions[i + 2]])
    }
    const [minX, minY, maxX, maxY] = job.bounds
    let edgeVertices = 0
    for (const [key, zs] of below) {
      const [x, y] = key.split(",").map(Number)
      if (x === minX || x === maxX || y === minY || y === maxY) {
        edgeVertices++
        expect(zs.length).toBeGreaterThanOrEqual(2)
        expect(Math.max(...zs) - Math.min(...zs)).toBeGreaterThan(2 * job.meshMaxError)
      } else expect(zs.length).toBe(1)
    }
    expect(edgeVertices).toBeGreaterThan(8)
    expect(mesh.indices.length / 3).toBeGreaterThan(mesh.triangles)
  })

  test("an inland tile is meshed coarser than a shore tile of the same relief", () => {
    const relief = (x: number, y: number) => 60 + 30 * Math.sin(x / 9) * Math.cos(y / 11)
    const inland = buildMesh(grid(TILE_PX, relief), job)
    const shore = buildMesh(
      grid(TILE_PX, (x, y) => (x === 0 && y === 0 ? -5 : relief(x, y))),
      job
    )
    expect(inland.inland).toBe(true)
    expect(shore.inland).toBe(false)
    expect(inland.triangles).toBeLessThan(shore.triangles / 2)
  })

  test("only the first tile set is despiked", () => {
    const spiked = () => grid(TILE_PX, (x, y) => (x === 128 && y === 128 ? 900 : 50))
    expect(buildMesh(spiked(), { ...job, legacy: true }).maxZ).toBeCloseTo(
      landHeight(50) * TERRAIN_EXAGGERATION,
      2
    )
    // version 2 is cleaned when it is built: what it says is the ground
    expect(buildMesh(spiked(), job).maxZ).toBeGreaterThan(400)
  })

  test("a tile that is missing is drawn as flat water", () => {
    const mesh = buildMesh(new Float32Array(TILE_PX * TILE_PX).fill(WATER_LEVEL_M), job)
    expect(mesh.minZ).toBe(mesh.maxZ)
    expect(mesh.maxZ).toBe(WATER_LEVEL_M * TERRAIN_EXAGGERATION)
  })
})
