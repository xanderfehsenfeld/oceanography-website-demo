import { Layer } from "@deck.gl/core"
import { describe, expect, test } from "vitest"

import { basemapColors, basemapLayers } from "../basemap"
import { TerrainTilesLayer } from "../terrain"

/**
 * deck.gl keeps tiles (and the layers drawn for them) cached, so a colour
 * that changes with the theme only reaches them through a new layer id or an
 * update trigger. A missing trigger leaves old-theme tiles on the map.
 */

type Triggers = Record<string, unknown>
const triggersOf = (layer: Layer) =>
  (layer.props as unknown as { updateTriggers: Triggers }).updateTriggers

/** The tile layer a terrain layer would draw, without a WebGL context. */
function terrainTileLayer(isDark: boolean, mode: "legacy" | "v2" = "legacy") {
  const colors = basemapColors(isDark)
  const terrain = new TerrainTilesLayer({
    id: "terrain",
    elevationData: "https://example.com/{z}/{x}/{y}.png",
    mode,
    color: colors.background.slice(0, 3) as [number, number, number],
    coastColor: colors.coastline,
    seaMaskId: "sea",
    detailZoom: 9,
  })
  terrain.state = {}
  return terrain.renderLayers()
}

describe("theme-dependent map layers", () => {
  test("terrain colours are update triggers for the cached tile meshes", () => {
    const light = terrainTileLayer(false)
    const dark = terrainTileLayer(true)
    expect(light.id).toBe(dark.id)
    expect(triggersOf(light).renderSubLayers).toEqual(
      expect.arrayContaining(basemapColors(false).background.slice(0, 3))
    )
    expect(triggersOf(dark).renderSubLayers).not.toEqual(
      triggersOf(light).renderSubLayers
    )
    // the trigger that reloads tiles must be untouched, so a theme switch
    // re-colours the meshes without fetching or meshing them again
    expect(triggersOf(dark).getTileData).toEqual(triggersOf(light).getTileData)
  })

  test("tiles are loaded again when the manifest arrives, and only then", () => {
    expect(triggersOf(terrainTileLayer(false, "v2")).getTileData).not.toEqual(
      triggersOf(terrainTileLayer(false, "legacy")).getTileData
    )
  })

  test("the sea floor's colours are update triggers too", () => {
    const floor = (isDark: boolean) => {
      const layer = new TerrainTilesLayer({
        id: "sea-floor",
        elevationData: "https://example.com/{z}/{x}/{y}.png",
        mode: "v2",
        seaFloor: {
          floorColor: isDark ? [54, 60, 66] : [210, 217, 218],
          waterColor: basemapColors(isDark).water.slice(0, 3) as [number, number, number],
          tint: { shallow: 0.35, deep: 0.88, fadeDepthM: 90 },
        },
      })
      layer.state = {}
      return layer.renderLayers()
    }
    expect(triggersOf(floor(true)).renderSubLayers).not.toEqual(
      triggersOf(floor(false)).renderSubLayers
    )
    expect(triggersOf(floor(true)).getTileData).toEqual(
      triggersOf(floor(false)).getTileData
    )
  })

  test("every basemap colour accessor has a trigger that changes with the theme", () => {
    const light = basemapLayers(false, 10)
    const dark = basemapLayers(true, 10)
    expect(light.map((l) => l.id)).toEqual(dark.map((l) => l.id))

    light.forEach((lightLayer, i) => {
      const darkLayer = dark[i]
      const colourProps = (["getFillColor", "getLineColor"] as const).filter(
        (name) =>
          JSON.stringify(lightLayer.props[name]) !==
            JSON.stringify(darkLayer.props[name]) ||
          typeof lightLayer.props[name] === "function"
      )
      expect(colourProps.length).toBeGreaterThan(0)
      for (const name of colourProps) {
        expect(
          triggersOf(lightLayer)[name],
          `${lightLayer.id}.${name}`
        ).toBeDefined()
        expect(triggersOf(darkLayer)[name], `${lightLayer.id}.${name}`).not.toEqual(
          triggersOf(lightLayer)[name]
        )
      }
    })
  })

  test("the draped sea fill is redrawn when the terrain takes the sea over", () => {
    const water = (seaDrawnByTerrain: boolean) =>
      basemapLayers(false, 10, seaDrawnByTerrain).find(
        (layer) => layer.id === "basemap-water"
      )!
    expect(triggersOf(water(true)).getFillColor).not.toEqual(
      triggersOf(water(false)).getFillColor
    )
    const fill = (seaDrawnByTerrain: boolean, cls: string) =>
      (water(seaDrawnByTerrain).props.getFillColor as (f: unknown) => number[])({
        properties: { class: cls },
      })
    // the sea is the water surface under the terrain; lakes stay draped
    expect(fill(true, "ocean")[3]).toBe(0)
    expect(fill(true, "lake")[3]).toBe(255)
    expect(fill(false, "ocean")[3]).toBe(255)
  })
})
