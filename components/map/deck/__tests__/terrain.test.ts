import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"

import { Layer } from "@deck.gl/core"
import { MaskExtension } from "@deck.gl/extensions"
import { ScatterplotLayer } from "@deck.gl/layers"
import { describe, expect, test, vi } from "vitest"

import { seaFloorHeight } from "../bathymetry"
import { fieldLayer } from "../field-layer"
import {
  depthZ,
  meshErrorForZoom,
  needsSharperCover,
  reliefForZoom,
  resolveTilesUrl,
  TERRAIN_EXAGGERATION,
  TILE_HOSTS,
} from "../terrain"
import { clipToMask, isSea, stackLayers } from "../water-mask"

const OWN = "https://xanderfehsenfeld.github.io/terrain-tiles/{z}/{x}/{y}.bin"

describe("tile hosts", () => {
  /**
   * The maps draw from our own tiles only: no third-party tile service
   * (AWS Terrain Tiles, a public OSM server, a map vendor's CDN) may be
   * built into them, as a default or as a fallback.
   */
  test("every URL in components/map/deck is on the allow-list", () => {
    const dir = path.join(__dirname, "..")
    const allowed = [
      ...TILE_HOSTS,
      // links in comments and attributions, not places tiles come from
      "github.com",
      "www.openstreetmap.org",
      "openmaptiles.org",
      "deck.gl",
    ]
    const found: string[] = []
    for (const file of readdirSync(dir)) {
      if (!/\.tsx?$/.test(file)) continue
      const source = readFileSync(path.join(dir, file), "utf8")
      for (const [, host] of source.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)) {
        if (!allowed.includes(host)) found.push(`${file}: ${host}`)
      }
      // tile URL templates must be ours
      for (const [url] of source.matchAll(
        /https?:\/\/[^\s"'`]*\{z\}[^\s"'`]*/g
      )) {
        expect(TILE_HOSTS, `${file}: ${url}`).toContain(
          new URL(url.replace(/[{}]/g, "")).hostname
        )
      }
      expect(source, file).not.toMatch(/amazonaws|elevation-tiles-prod|mapzen/i)
    }
    expect(found).toEqual([])
  })

  test("the default is our own tile set", () => {
    expect(resolveTilesUrl(undefined, true)).toBe(OWN)
    expect(resolveTilesUrl("", false)).toBe(OWN)
    expect(TILE_HOSTS).toContain(new URL(OWN.replace(/[{}]/g, "")).hostname)
  })

  test("the old 'aws' shortcut no longer selects anything", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    expect(resolveTilesUrl("aws", false)).toBe(OWN)
    expect(resolveTilesUrl("aws", true)).toBe(OWN)
    warn.mockRestore()
  })

  test("a production build ignores an override that is not ours", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined)
    const other = "https://tiles.example.com/{z}/{x}/{y}.png"
    expect(resolveTilesUrl(other, true)).toBe(OWN)
    expect(warn).toHaveBeenCalled()
    // while developing, any copy of the tiles may be tried
    expect(resolveTilesUrl(other, false)).toBe(other)
    const local = "http://localhost:8766/{z}/{x}/{y}.png"
    expect(resolveTilesUrl(local, true)).toBe(local)
    warn.mockRestore()
  })
})

describe("terrain detail", () => {
  test("mesh error is 9 m where tiles are finest and doubles per zoom out", () => {
    expect(meshErrorForZoom(13)).toBe(9)
    expect(meshErrorForZoom(12)).toBe(9)
    expect(meshErrorForZoom(11)).toBe(18)
    expect(meshErrorForZoom(8)).toBe(144)
    // and stops growing, so a far view still has relief
    expect(meshErrorForZoom(5)).toBe(meshErrorForZoom(7))
  })

  test("a tile's draped basemap is painted again once the camera is two zooms past it", () => {
    // detailZoom is ceil(camera zoom + 0.5): a zoom-11 tile at camera zoom
    // 11.4 has detailZoom 12, the zoom its texture was painted at
    expect(needsSharperCover(11, 11)).toBe(false)
    expect(needsSharperCover(11, 12)).toBe(false)
    expect(needsSharperCover(11, 13)).toBe(true)
    expect(needsSharperCover(13, 15)).toBe(true)
  })
})

describe("land above the data", () => {
  const dots = (id: string, extra = {}) =>
    new ScatterplotLayer({ id, data: [], ...extra })
  const masked = (layer: Layer) =>
    (layer.props.extensions ?? []).some((e) => e instanceof MaskExtension)
  const maskProps = (layer: Layer) =>
    layer.props as unknown as { maskId?: string; maskByInstance?: boolean }

  test("every data layer is clipped to the water mask, per pixel", () => {
    const out = clipToMask(
      [dots("a"), [dots("b"), null, [dots("c")]], false],
      "water"
    )
    expect(out.map((layer) => layer.id)).toEqual(["a", "b", "c"])
    for (const layer of out) {
      expect(masked(layer)).toBe(true)
      expect(maskProps(layer).maskId).toBe("water")
      // a dot that straddles the shore is cut, not dropped or kept whole
      expect(maskProps(layer).maskByInstance).toBe(false)
    }
  })

  test("a layer's own extensions are kept, and its own mask is left alone", () => {
    const own = new MaskExtension()
    const [mine, other] = clipToMask(
      [dots("mine", { extensions: [own], maskId: "mine" }), dots("other")],
      "water"
    )
    expect(mine.props.extensions).toEqual([own])
    expect(maskProps(mine).maskId).toBe("mine")
    expect(maskProps(other).maskId).toBe("water")
  })

  const stack = (waterMaskId: string | null) =>
    stackLayers({
      masks: [dots("mask")],
      base: [dots("water-surface"), dots("terrain"), dots("basemap")],
      data: [dots("drifters"), [dots("trails")]],
      overlay: [dots("reticule")],
      waterMaskId,
    }).flat() as Layer[]

  test("the map's layers are drawn in order: map, clipped data, overlay", () => {
    const layers = stack("water")
    expect(layers.map((layer) => layer.id)).toEqual([
      "mask",
      "water-surface",
      "terrain",
      "basemap",
      "drifters",
      "trails",
      "reticule",
    ])
    expect(layers.filter(masked).map((layer) => layer.id)).toEqual([
      "drifters",
      "trails",
    ])
  })

  test("until the water polygons have loaded, the data is drawn as it is", () => {
    expect(stack(null).filter(masked)).toEqual([])
    expect(stack(null).map((layer) => layer.id)).toContain("drifters")
  })

  test("only the ocean class is the sea; lakes and rivers stay on the land", () => {
    expect(isSea({ properties: { class: "ocean" } } as never)).toBe(true)
    expect(isSea({ properties: { class: "lake" } } as never)).toBe(false)
    expect(isSea({ properties: { class: "river" } } as never)).toBe(false)
  })
})

describe("a field of one depth", () => {
  test("is level with a floor that deep, at every zoom", () => {
    for (const zoom of [7, 9, 10.5, 13])
      expect(depthZ(100, zoom)).toBeCloseTo(
        seaFloorHeight(100) * TERRAIN_EXAGGERATION * reliefForZoom(zoom)
      )
    expect(depthZ(100, 8)).toBeLessThan(depthZ(30, 8))
    expect(depthZ(30, 8)).toBeLessThan(depthZ(10, 8))
  })

  test("is a flat sheet at that height", () => {
    const grid = { bounds: { west: -125, east: -122, south: 46, north: 49 } }
    const corners = (z?: number) =>
      (
        fieldLayer({ id: "f", grid, values: null, scale: {}, z } as never)
          .props as unknown as { bounds: number[][] }
      ).bounds
    expect(corners(-900).map((c) => c[2])).toEqual([-900, -900, -900, -900])
    expect(corners().map((c) => c[2])).toEqual([0, 0, 0, 0])
    // the same array while nothing changed: a new one rebuilds the mesh
    expect(corners(-5)).toBe(corners(-5))
  })
})
