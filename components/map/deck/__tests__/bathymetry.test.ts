import { describe, expect, test } from "vitest"

import { shortSourceName, terrainSources } from "../../attribution"
import {
  DEPTH_SCALE,
  SEA_FLOOR_COLOR,
  SEA_FLOOR_MIN_M,
  seaFloorHeight,
  SHORE_HEIGHT_M,
  WATER_TINT,
  waterFraction,
} from "../bathymetry"
import {
  buildMesh,
  TERRAIN_EXAGGERATION,
  TILE_PX,
  TileJob,
  WATER_LEVEL_M,
} from "../terrain-pipeline"
import {
  FLOOR_RULES,
  parseManifest,
  selectTiles,
  TerrainManifest,
} from "../terrain-manifest"

describe("seaFloorHeight", () => {
  test("the shoreline (and anything above it) sits just under the land's low ground", () => {
    expect(seaFloorHeight(0)).toBe(SHORE_HEIGHT_M)
    expect(seaFloorHeight(-5)).toBe(SHORE_HEIGHT_M)
    expect(SHORE_HEIGHT_M).toBeLessThan(WATER_LEVEL_M)
  })

  test("deeper is always lower", () => {
    let last = seaFloorHeight(0)
    for (const depth of [1, 5, 20, 80, 250, 1000, 3000, 9000]) {
      const height = seaFloorHeight(depth)
      expect(height).toBeLessThan(last)
      last = height
    }
  })

  test("shallow water keeps its shape; deep water is compressed", () => {
    // relief below the shore, in metres of depth (undoing DEPTH_SCALE)
    const drawn = (depth: number) =>
      (seaFloorHeight(0) - seaFloorHeight(depth)) / DEPTH_SCALE
    // near the shore a metre of depth is DEPTH_SCALE metres of relief
    expect(drawn(1)).toBeCloseTo(1, 2)
    // Puget Sound's deepest basin (about 280 m) is drawn most of its depth
    expect(drawn(280)).toBeGreaterThan(200)
    expect(drawn(280)).toBeLessThan(280)
    // but the abyss off the shelf is not ten times that
    expect(drawn(3000)).toBeLessThan(1000)
    expect(SEA_FLOOR_MIN_M).toBeLessThan(seaFloorHeight(5000))
  })
})

describe("waterFraction", () => {
  const { on, subtle } = WATER_TINT

  test("goes from the shallow share at the shore to the deep share", () => {
    expect(waterFraction(0, on)).toBeCloseTo(on.shallow)
    expect(waterFraction(5000, on)).toBeCloseTo(on.deep)
    let last = waterFraction(0, on)
    for (const depth of [2, 10, 50, 200, 1000]) {
      const share = waterFraction(depth, on)
      expect(share).toBeGreaterThan(last)
      last = share
    }
  })

  test("a tidal flat is still water, and the deepest floor still shows", () => {
    for (const tint of [on, subtle]) {
      // some water colour even at the shore, so a flat is not a beach
      expect(waterFraction(0, tint)).toBeGreaterThan(0)
      expect(waterFraction(11000, tint)).toBeLessThan(1)
    }
    // the floor is what `on` is for: at least a third of it shows anywhere
    expect(waterFraction(11000, on)).toBeLessThanOrEqual(0.67)
  })

  test("subtle shows less of the floor at every depth", () => {
    for (const depth of [0, 5, 30, 120, 600, 3000])
      expect(waterFraction(depth, subtle)).toBeGreaterThan(
        waterFraction(depth, on)
      )
  })

  test("the floor is lighter than the dark theme's and darker than the light theme's land", () => {
    const luminance = ([r, g, b]: number[]) => 0.2126 * r + 0.7152 * g + 0.0722 * b
    expect(luminance(SEA_FLOOR_COLOR.light)).toBeLessThan(luminance([242, 243, 240]))
    expect(luminance(SEA_FLOOR_COLOR.dark)).toBeGreaterThan(luminance([34, 34, 34]))
  })
})

describe("sea floor mesh", () => {
  const job: TileJob = {
    url: null,
    bounds: [81.75, 333, 82, 333.25],
    legacy: false,
    meshMaxError: 1,
    surface: "floor",
  }
  // land in the west, a basin 200 m deep in the east
  const heights = () => {
    const h = new Float32Array(TILE_PX * TILE_PX)
    for (let y = 0; y < TILE_PX; y++)
      for (let x = 0; x < TILE_PX; x++)
        h[y * TILE_PX + x] = x < 64 ? 40 : -Math.min(200, (x - 64) * 2)
    return h
  }

  test("land is flat at the shore's height and the basin is at its compressed depth", () => {
    const mesh = buildMesh(heights(), job)
    expect(mesh.maxZ).toBeCloseTo(SHORE_HEIGHT_M * TERRAIN_EXAGGERATION, 4)
    expect(mesh.minZ).toBeCloseTo(seaFloorHeight(200) * TERRAIN_EXAGGERATION, 3)
    // never up to the water surface the data is drawn on
    expect(mesh.maxZ).toBeLessThan(0)
  })

  test("every vertex carries its depth, skirts included", () => {
    const mesh = buildMesh(heights(), job)
    const depths = mesh.depths!
    expect(depths.length).toBe(mesh.positions.length)
    const [minX, , maxX] = job.bounds
    for (let i = 0; i < depths.length; i += 3) {
      // three equal components: it travels as a vertex colour
      expect(depths[i + 1]).toBe(depths[i])
      expect(depths[i + 2]).toBe(depths[i])
      expect(depths[i]).toBeGreaterThanOrEqual(0)
      const x = (mesh.positions[i] - minX) / (maxX - minX)
      if (x < 0.2) expect(depths[i]).toBe(0)
      if (x > 0.7) expect(depths[i]).toBeCloseTo(200, 3)
    }
  })

  test("the land mesh has no depths", () => {
    expect(buildMesh(heights(), { ...job, surface: "land" }).depths).toBeUndefined()
  })
})

describe("sea floor tiles", () => {
  const manifest = parseManifest({
    version: 2,
    minzoom: 5,
    maxzoom: 8,
    bathymetry: true,
    index: {
      zooms: {
        5: { x: 0, y: 0, w: 1, h: 1, rows: ["S"] },
        6: { x: 0, y: 0, w: 2, h: 2, rows: ["LS", "SW"] },
        7: { x: 0, y: 0, w: 4, h: 4, rows: ["LLSS", "LLSS", "SSWW", "SSWW"] },
        8: { x: 0, y: 0, w: 8, h: 8, rows: Array(8).fill("LLLLSSWW") },
      },
    },
  }) as TerrainManifest
  const wanted = (z: number) => {
    const tiles = []
    for (let x = 0; x < 2 ** (z - 5); x++)
      for (let y = 0; y < 2 ** (z - 5); y++) tiles.push({ x, y, z })
    return tiles
  }

  test("land tiles, which have no floor, stay as coarse as they come", () => {
    const tiles = selectTiles(manifest, wanted(8), FLOOR_RULES)
    expect(tiles).toContainEqual({ x: 0, y: 0, z: 6 })
  })

  test("the floor follows one zoom behind the camera", () => {
    const tiles = selectTiles(manifest, wanted(8), FLOOR_RULES)
    expect(Math.max(...tiles.map(({ z }) => z))).toBe(7)
    expect(tiles).toContainEqual({ x: 2, y: 2, z: 7 })
  })
})

describe("terrain attribution from the manifest", () => {
  const sources = [
    { name: "USGS 3D Elevation Program (3DEP), 1/3 arc-second DEM", url: "https://a" },
    { name: "NOAA National Centers for Environmental Information: coastal digital elevation models (CUDEM)", url: "https://b" },
    { name: "NOAA National Centers for Environmental Information, ETOPO 2022", url: "https://c" },
    { name: "OpenStreetMap contributors (the coastline)", url: "https://d" },
  ]

  test("names are cut at the first bracket, comma or colon", () => {
    expect(shortSourceName(sources[0].name)).toBe("USGS 3D Elevation Program")
    expect(shortSourceName(sources[1].name)).toBe(
      "NOAA National Centers for Environmental Information"
    )
  })

  test("one link per organisation, in the manifest's order, without OpenStreetMap", () => {
    expect(terrainSources(sources).map(({ label, url }) => [label, url])).toEqual([
      ["USGS 3D Elevation Program", "https://a"],
      ["NOAA National Centers for Environmental Information", "https://b"],
    ])
  })
})
