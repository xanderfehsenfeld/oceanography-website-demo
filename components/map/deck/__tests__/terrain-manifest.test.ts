import { describe, expect, test, vi } from "vitest"

import {
  encodingOf,
  fetchTerrainMode,
  LAND_RULES,
  manifestUrl,
  parseManifest,
  resolveTile,
  selectTiles,
  TerrainManifest,
  tileKind,
  tileTemplate,
} from "../terrain-manifest"

/**
 * A small tile set: one tile at zoom 5, refined everywhere to zoom 7 (the
 * "base zoom" here), and along the shore to zoom 9.
 *
 * Zoom 6:  L S      zoom 7:  L L S S
 *          S W               L L S S
 *                            S S W W
 *                            S S W W
 * Only the zoom-7 tile (2, 0) has children at zoom 8, and only its child
 * (4, 0) has children at zoom 9.
 */
const manifest = parseManifest({
  version: 2,
  minzoom: 5,
  maxzoom: 9,
  baseZoom: 7,
  bathymetry: true,
  attribution: [{ name: "A survey", url: "https://example.com/a" }, { name: 3 }],
  index: {
    zooms: {
      5: { x: 0, y: 0, w: 1, h: 1, rows: ["S"] },
      6: { x: 0, y: 0, w: 2, h: 2, rows: ["LS", "SW"] },
      7: { x: 0, y: 0, w: 4, h: 4, rows: ["LLSS", "LLSS", "SSWW", "SSWW"] },
      8: { x: 4, y: 0, w: 2, h: 2, rows: ["SL", "SW"] },
      9: { x: 8, y: 0, w: 2, h: 2, rows: ["SL", "LL"] },
    },
  },
}) as TerrainManifest

describe("parseManifest", () => {
  test("reads a version 2 manifest", () => {
    expect(manifest).not.toBeNull()
    expect(manifest.maxzoom).toBe(9)
    expect(manifest.bathymetry).toBe(true)
    // entries without a name and a url are dropped
    expect(manifest.attribution).toEqual([
      { name: "A survey", url: "https://example.com/a" },
    ])
  })

  test("reads a version 3 manifest: its own tile files", () => {
    const v3 = parseManifest({
      ...manifest,
      version: 3,
      tiles: "{z}/{x}/{y}.bin",
      encoding: "hq16",
    })
    expect(v3).toMatchObject({ version: 3, tiles: "{z}/{x}/{y}.bin", encoding: "hq16" })
    expect(manifest.encoding).toBe("terrarium")
  })

  test.each([
    ["nothing", null],
    ["version 3 without tiles", { ...manifest, version: 3, encoding: "hq16" }],
    [
      "version 3 tiles elsewhere",
      { ...manifest, version: 3, tiles: "https://elsewhere.example/{z}/{x}/{y}.bin", encoding: "hq16" },
    ],
    ["version 3 in another encoding", { ...manifest, version: 3, tiles: "{z}/{x}/{y}.bin", encoding: "lerc" }],
    ["a string", "<html>Not found</html>"],
    ["another version", { version: 1, minzoom: 5, maxzoom: 11 }],
    ["no index", { version: 2, minzoom: 5, maxzoom: 5 }],
    [
      "a zoom missing from the index",
      { version: 2, minzoom: 5, maxzoom: 6, index: { zooms: { 5: { x: 0, y: 0, w: 1, h: 1, rows: ["S"] } } } },
    ],
    [
      "rows that do not match the grid's size",
      { version: 2, minzoom: 5, maxzoom: 5, index: { zooms: { 5: { x: 0, y: 0, w: 2, h: 1, rows: ["S"] } } } },
    ],
  ])("rejects %s", (_, json) => {
    expect(parseManifest(json)).toBeNull()
  })
})

describe("tileKind", () => {
  test("looks a tile up in its zoom's grid", () => {
    expect(tileKind(manifest, { x: 1, y: 0, z: 6 })).toBe("S")
    expect(tileKind(manifest, { x: 1, y: 1, z: 6 })).toBe("W")
    expect(tileKind(manifest, { x: 5, y: 0, z: 8 })).toBe("L")
  })

  test("is '.' outside the grid and at zooms the tile set lacks", () => {
    expect(tileKind(manifest, { x: 3, y: 0, z: 8 })).toBe(".")
    expect(tileKind(manifest, { x: 4, y: 2, z: 8 })).toBe(".")
    expect(tileKind(manifest, { x: 0, y: 0, z: 4 })).toBe(".")
    expect(tileKind(manifest, { x: 0, y: 0, z: 12 })).toBe(".")
  })
})

describe("resolveTile", () => {
  test("a shore tile is refined as far as the tile set goes", () => {
    expect(resolveTile(manifest, { x: 8, y: 0, z: 9 })).toEqual({
      x: 8,
      y: 0,
      z: 9,
      kind: "S",
    })
  })

  test("where the detail stops, the last tile that exists is used", () => {
    // zoom-7 tile (3, 0) is shore but has no children
    expect(resolveTile(manifest, { x: 12, y: 0, z: 9 })).toMatchObject({
      x: 3,
      y: 0,
      z: 7,
    })
    // a camera past the last zoom still gets the last zoom's tile
    expect(resolveTile(manifest, { x: 32, y: 0, z: 11 })).toMatchObject({
      x: 8,
      y: 0,
      z: 9,
    })
  })

  test("inland tiles follow the camera as far as the tile set has them", () => {
    // inland from zoom 11 to 13: no longer held at zoom 11
    const inland = parseManifest({
      version: 2,
      minzoom: 11,
      maxzoom: 13,
      index: {
        zooms: {
          11: { x: 0, y: 0, w: 1, h: 1, rows: ["L"] },
          12: { x: 0, y: 0, w: 2, h: 2, rows: ["LL", "LL"] },
          13: { x: 0, y: 0, w: 4, h: 4, rows: ["LLLL", "LLLL", "LLLL", "LLLL"] },
        },
      },
    }) as TerrainManifest
    expect(resolveTile(inland, { x: 3, y: 3, z: 13 })).toMatchObject({ x: 3, y: 3, z: 13, kind: "L" })
  })

  test("inland tiles stop at the rules' zoom even where finer ones exist", () => {
    const rules = { ...LAND_RULES, inland: { lag: 0, maxZoom: 8 } }
    // (9, 0, 9) is inland; its inland parent... is shore, so 9 is reached
    expect(resolveTile(manifest, { x: 9, y: 0, z: 9 }, rules)).toMatchObject({
      z: 9,
      kind: "L",
    })
    // (5, 0, 8) is inland and may not be refined past zoom 8
    expect(resolveTile(manifest, { x: 10, y: 0, z: 9 }, rules)).toMatchObject({
      x: 5,
      y: 0,
      z: 8,
      kind: "L",
    })
    // (0, 0, 6) is inland with inland children: capped at the rules' zoom
    expect(
      resolveTile(manifest, { x: 0, y: 0, z: 7 }, { ...rules, inland: { lag: 0, maxZoom: 6 } })
    ).toMatchObject({ x: 0, y: 0, z: 6 })
  })

  test("lag keeps a kind of tile behind the camera", () => {
    const rules = { ...LAND_RULES, sea: { lag: 1, maxZoom: 9 } }
    // all-sea (1, 1, 6): at camera zoom 7 it stays at 6
    expect(resolveTile(manifest, { x: 2, y: 2, z: 7 }, rules)).toMatchObject({
      x: 1,
      y: 1,
      z: 6,
      kind: "W",
    })
  })

  test("a camera below the lowest zoom gets nothing coarser than exists", () => {
    expect(resolveTile(manifest, { x: 0, y: 0, z: 3 })).toBeNull()
    expect(resolveTile(manifest, { x: 0, y: 0, z: 5 })).toMatchObject({ z: 5 })
  })

  test("null outside the tile set", () => {
    expect(resolveTile(manifest, { x: 40, y: 40, z: 9 })).toBeNull()
  })
})

describe("selectTiles", () => {
  const wanted = (z: number, size: number) => {
    const tiles = []
    for (let x = 0; x < size; x++)
      for (let y = 0; y < size; y++) tiles.push({ x, y, z })
    return tiles
  }

  test("only asks for tiles the manifest has", () => {
    for (const z of [5, 6, 7, 8, 9, 10]) {
      const tiles = selectTiles(manifest, wanted(z, 2 ** (z - 5)))
      for (const tile of tiles)
        expect(tileKind(manifest, tile), JSON.stringify(tile)).not.toBe(".")
    }
  })

  test("the chosen tiles cover the area once, without overlap", () => {
    const tiles = selectTiles(manifest, wanted(9, 16))
    // area in zoom-9 tiles
    const area = tiles.reduce((sum, { z }) => sum + 4 ** (9 - z), 0)
    expect(area).toBe(16 * 16)
    const keys = new Set(tiles.map(({ x, y, z }) => `${z}/${x}/${y}`))
    expect(keys.size).toBe(tiles.length)
    for (const { x, y, z } of tiles)
      for (let up = 1; z - up >= 5; up++)
        expect(keys.has(`${z - up}/${x >> up}/${y >> up}`)).toBe(false)
  })

  test("uses the finest zoom only along the shore", () => {
    const tiles = selectTiles(manifest, wanted(9, 16))
    const finest = tiles.filter(({ z }) => z === 9)
    expect(finest.length).toBe(4)
    // the all-sea quarter stays two zooms behind the camera
    expect(tiles).toContainEqual({ x: 2, y: 2, z: 7 })
    expect(
      selectTiles(manifest, wanted(8, 8)).filter(({ z }) => z === 6)
    ).toEqual([{ x: 1, y: 1, z: 6 }])
  })

  test("keeps wanted tiles outside the tile set, to be drawn flat", () => {
    expect(selectTiles(manifest, [{ x: 40, y: 40, z: 9 }])).toEqual([
      { x: 40, y: 40, z: 9 },
    ])
  })
})

describe("fetchTerrainMode", () => {
  const tiles = "https://example.com/tiles/{z}/{x}/{y}.png"
  const respond = (ok: boolean, json: () => unknown) =>
    vi.fn(async () => ({ ok, json: async () => json() })) as unknown as typeof fetch

  test("asks for manifest.json beside the tiles", async () => {
    expect(manifestUrl(tiles)).toBe("https://example.com/tiles/manifest.json")
    const fetcher = respond(true, () => ({}))
    await fetchTerrainMode(tiles, fetcher)
    expect(fetcher).toHaveBeenCalledWith(
      "https://example.com/tiles/manifest.json",
      expect.anything()
    )
  })

  test("v2 when the manifest is there", async () => {
    const mode = await fetchTerrainMode(
      tiles,
      respond(true, () => ({ ...manifest }))
    )
    expect(mode.status).toBe("v2")
    expect(mode.manifest?.maxzoom).toBe(9)
  })

  test.each([
    ["a 404", respond(false, () => ({}))],
    ["a page that is not JSON", respond(true, () => { throw new SyntaxError("<") })],
    ["another version", respond(true, () => ({ version: 4 }))],
    ["an unusable version 3", respond(true, () => ({ version: 3 }))],
    ["a network error", vi.fn(async () => { throw new TypeError("failed") }) as unknown as typeof fetch],
  ])("legacy on %s", async (_, fetcher) => {
    expect(await fetchTerrainMode(tiles, fetcher)).toEqual({
      status: "legacy",
      manifest: null,
    })
  })

  test("asks again after a network error or a server error", async () => {
    for (const failure of [
      async () => { throw new TypeError("failed") },
      async () => ({ ok: false, status: 503, json: async () => ({}) }),
    ]) {
      const fetcher = vi
        .fn()
        .mockImplementationOnce(failure)
        .mockImplementationOnce(async () => ({ ok: true, status: 200, json: async () => ({ ...manifest }) }))
      const mode = await fetchTerrainMode(tiles, fetcher as unknown as typeof fetch)
      expect(mode.status).toBe("v2")
      expect(fetcher).toHaveBeenCalledTimes(2)
    }
  })

  test("gives up after a few failed requests", async () => {
    const fetcher = vi.fn(async () => { throw new TypeError("failed") })
    const mode = await fetchTerrainMode(tiles, fetcher as unknown as typeof fetch, 10, 3)
    expect(mode.status).toBe("legacy")
    expect(fetcher).toHaveBeenCalledTimes(3)
  })

  test("does not ask again when there is no manifest", async () => {
    const fetcher = vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) }))
    await fetchTerrainMode(tiles, fetcher as unknown as typeof fetch)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })

  test("legacy when the manifest does not arrive in time", async () => {
    const never = ((_: string, init: RequestInit) =>
      new Promise((_, reject) =>
        init.signal!.addEventListener("abort", () => reject(new Error("aborted")))
      )) as unknown as typeof fetch
    expect((await fetchTerrainMode(tiles, never, 10)).status).toBe("legacy")
  })
})

describe("tileTemplate", () => {
  const tiles = "https://example.com/terrain/{z}/{x}/{y}.png"
  test("the given address for a version 2 tile set", () => {
    expect(tileTemplate(tiles, manifest)).toBe(tiles)
    expect(tileTemplate(tiles, null)).toBe(tiles)
  })
  test("the manifest's own files, beside it, for version 3", () => {
    const v3 = { ...manifest, version: 3, tiles: "{z}/{x}/{y}.bin" } as TerrainManifest
    expect(tileTemplate(tiles, v3)).toBe("https://example.com/terrain/{z}/{x}/{y}.bin")
  })
})

describe("encodingOf", () => {
  test("without a manifest the address says how tiles hold heights", () => {
    expect(encodingOf("https://example.com/t/{z}/{x}/{y}.bin")).toBe("hq16")
    expect(encodingOf("https://example.com/t/{z}/{x}/{y}.png")).toBe("terrarium")
  })
})
