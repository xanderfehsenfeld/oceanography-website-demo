import { readFileSync, statSync } from "fs"
import path from "path"

import { describe, expect, test } from "vitest"

import { linkedView } from "../deck-map"
import {
  effectiveZoom,
  labelOpacity,
  labelsOverlap,
  labelText,
  parsePlaces,
  Place,
  placeLabelColors,
  placeLabelLayers,
  RANK_MIN_ZOOM,
  selectLabels,
  tiltScale,
} from "../place-labels"

const FILE = path.join(process.cwd(), "public/data/places.json")
const collection = JSON.parse(readFileSync(FILE, "utf-8"))
const features: {
  id: string
  properties: {
    name: string
    kind: string
    rank: number
    label: [number, number]
    angle?: number
    view: { lat: number; lng: number; zoom: number }
    aliases?: string[]
    source: string
  }
  geometry: { type: string; coordinates: [number, number] }
}[] = collection.features
const places = parsePlaces(collection)

const KINDS = [
  "ocean",
  "sea",
  "strait",
  "sound",
  "basin",
  "canal",
  "inlet",
  "passage",
  "channel",
  "bay",
  "harbor",
  "river-mouth",
  "lake",
  "bank",
  "canyon",
  "land",
  "city",
]
const LAND = ["land", "city"]

describe("public/data/places.json", () => {
  test("is a small GeoJSON FeatureCollection", () => {
    expect(collection.type).toBe("FeatureCollection")
    expect(statSync(FILE).size).toBeLessThan(60 * 1024)
    for (const feature of features) {
      expect(feature.geometry.type, feature.id).toBe("Point")
      expect(feature.geometry.coordinates, feature.id).toEqual(
        feature.properties.label
      )
    }
  })

  test("records its sources, with the statement the Canadian licence asks for", () => {
    const licences = collection.attribution.map(
      (source: { licence?: string }) => source.licence
    )
    expect(licences).toContain("Public domain (US Government work)")
    expect(licences).toContain("Open Government Licence - Canada")
    expect(JSON.stringify(collection.attribution)).toContain(
      "Contains information licensed under the Open Government Licence - Canada."
    )
    for (const { properties, id } of features)
      expect(properties.source, id).toMatch(/^(gnis:\d+|cgndb:[A-Z]{5}|hand)$/)
  })

  test("ids are unique slugs, and no two places of a kind share a name", () => {
    const ids = features.map((feature) => feature.id)
    expect(new Set(ids).size).toBe(ids.length)
    ids.forEach((id) => expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/))

    const named = features.map(
      ({ properties }) => `${properties.kind}: ${properties.name}`
    )
    expect(new Set(named).size).toBe(named.length)
  })

  test("kinds, ranks and angles are ones the map knows", () => {
    for (const { id, properties } of features) {
      expect(KINDS, id).toContain(properties.kind)
      expect([0, 1, 2, 3, 4, 5], id).toContain(properties.rank)
      if (properties.angle !== undefined) {
        // reads left to right
        expect(properties.angle, id).toBeGreaterThan(-90)
        expect(properties.angle, id).toBeLessThanOrEqual(90)
      }
    }
  })

  test("labels and search targets are inside the mapped area", () => {
    const [west, south, east, north] = collection.bbox
    for (const { id, properties } of features) {
      const [lng, lat] = properties.label
      expect(lng, id).toBeGreaterThanOrEqual(west)
      expect(lng, id).toBeLessThanOrEqual(east)
      expect(lat, id).toBeGreaterThanOrEqual(south)
      expect(lat, id).toBeLessThanOrEqual(north)
      expect(properties.view.lat, id).toBe(lat)
      expect(properties.view.lng, id).toBe(lng)
      // the site's zoom scale, within the map's limits
      expect(properties.view.zoom, id).toBeGreaterThanOrEqual(7)
      expect(properties.view.zoom, id).toBeLessThanOrEqual(15)
    }
  })

  test("covers the water bodies the site talks about", () => {
    const names = new Set(features.map((feature) => feature.properties.name))
    for (const name of [
      "Strait of Juan de Fuca",
      "Strait of Georgia",
      "Puget Sound",
      "Hood Canal",
      "Admiralty Inlet",
      "Possession Sound",
      "Saratoga Passage",
      "Whidbey Basin",
      "Main Basin",
      "South Sound",
      "Tacoma Narrows",
      "Haro Strait",
      "Rosario Strait",
      "Bellingham Bay",
      "Willapa Bay",
      "Grays Harbor",
      "Columbia River",
    ])
      expect(names, name).toContain(name)

    const water = features.filter(({ properties }) => !LAND.includes(properties.kind))
    expect(water.length).toBeGreaterThanOrEqual(40)
  })

  test("few names are always on, and land names stay a handful", () => {
    const always = features.filter(({ properties }) => properties.rank === 1)
    expect(always.length).toBeLessThanOrEqual(8)
    const land = features.filter(({ properties }) => LAND.includes(properties.kind))
    expect(land.length).toBeLessThanOrEqual(8)
    // names made up by hand are only the ones no gazetteer file has
    for (const { id, properties } of features)
      if (properties.source === "hand")
        expect(["basin", "bank", "canyon"], id).toContain(properties.kind)
  })
})

describe("which labels show", () => {
  const namesAt = (zoom: number) =>
    selectLabels(places, zoom).map((place) => place.name)

  test("places never labelled (rank 0) are left out", () => {
    expect(features.some((feature) => feature.properties.rank === 0)).toBe(true)
    expect(places.every((place) => place.rank > 0)).toBe(true)
  })

  test("the regional map has a handful of names", () => {
    for (const zoom of [6, 7, 7.5]) {
      const names = namesAt(zoom)
      expect(names.length, `zoom ${zoom}`).toBeLessThanOrEqual(8)
      expect(names).toEqual(
        expect.arrayContaining([
          "Pacific Ocean",
          "Strait of Juan de Fuca",
          "Strait of Georgia",
          "Puget Sound",
        ])
      )
    }
  })

  test("more names appear as the map zooms in", () => {
    const counts = [7, 8.5, 10, 11, 12.5].map((zoom) => namesAt(zoom).length)
    for (let i = 1; i < counts.length; i++)
      expect(counts[i]).toBeGreaterThan(counts[i - 1])
    expect(namesAt(12.5)).toEqual(
      expect.arrayContaining(["Budd Inlet", "Tacoma Narrows", "Deception Pass"])
    )
  })

  test("no two labels overlap, and the more important one wins", () => {
    for (const zoom of [6, 7, 8, 9, 10, 11, 12, 13, 14]) {
      const shown = selectLabels(places, zoom)
      for (let i = 0; i < shown.length; i++)
        for (let j = i + 1; j < shown.length; j++)
          expect(
            labelsOverlap(shown[i], shown[j], zoom),
            `${shown[i].name} / ${shown[j].name} at zoom ${zoom}`
          ).toBe(false)

      const hidden = places.filter(
        (place) => labelOpacity(place, zoom) > 0 && !shown.includes(place)
      )
      for (const place of hidden)
        expect(
          shown.some(
            (other) => other.rank <= place.rank && labelsOverlap(place, other, zoom)
          ),
          `${place.name} at zoom ${zoom}`
        ).toBe(true)
    }
  })

  test("a rank fades in at its zoom; land names fade out close in", () => {
    const inlet = { kind: "inlet" as const, rank: 4 }
    expect(labelOpacity(inlet, RANK_MIN_ZOOM[4] - 0.01)).toBe(0)
    expect(labelOpacity(inlet, RANK_MIN_ZOOM[4] + 0.25)).toBeCloseTo(0.5)
    expect(labelOpacity(inlet, 14)).toBe(1)
    expect(labelOpacity({ kind: "ocean", rank: 1 }, 5)).toBe(1)

    const city = { kind: "city" as const, rank: 2 }
    expect(labelOpacity(city, 9)).toBe(1)
    expect(labelOpacity(city, 12)).toBe(0)
    expect(namesAt(12.5)).not.toContain("Seattle")
  })

  test("a tilted map sets the letters larger and so shows fewer", () => {
    expect(tiltScale(0)).toBe(1)
    expect(tiltScale(45)).toBeCloseTo(1.19, 2)
    expect(tiltScale(80)).toBe(tiltScale(60))
    expect(effectiveZoom(9, 0)).toBe(9)
    expect(effectiveZoom(9, 45)).toBeCloseTo(8.75, 2)
  })

  test("large features are letter-spaced, the ocean in capitals", () => {
    const text = (name: string) =>
      labelText(places.find((place) => place.name === name)!)
    expect(text("Pacific Ocean").replace(/\u200a/g, "")).toBe("PACIFIC OCEAN")
    expect(text("Puget Sound")).toContain("\u200a")
    expect(text("Budd Inlet")).toBe("Budd Inlet")
  })
})

describe("place label layers", () => {
  const selected = selectLabels(places, 9.6)
  const layers = (isDark: boolean, bearing = 0) =>
    placeLabelLayers({ places, selected, isDark, zoom: 9.6, bearing })
  const triggers = (layer: { props: unknown }) =>
    (layer.props as { updateTriggers: Record<string, unknown> }).updateTriggers

  test("the theme changes the colours, through update triggers", () => {
    const light = layers(false)
    const dark = layers(true)
    expect(light.length).toBeGreaterThan(1)
    expect(light.map((layer) => layer.id)).toEqual(dark.map((layer) => layer.id))

    light.forEach((lightLayer, i) => {
      const darkLayer = dark[i]
      expect(darkLayer.props.getColor).not.toEqual(lightLayer.props.getColor)
      expect(darkLayer.props.outlineColor).not.toEqual(lightLayer.props.outlineColor)
      // deck.gl keeps the glyphs' colours until this changes (see
      // theme-layers.test.ts)
      expect(triggers(darkLayer).getColor).not.toEqual(triggers(lightLayer).getColor)
      // the text itself is not laid out again
      expect(darkLayer.props.data).toBe(lightLayer.props.data)
    })
  })

  test("water names are close to the water, yet legible on it", () => {
    const luminance = (rgb: number[]) =>
      rgb
        .slice(0, 3)
        .map((c) => c / 255)
        .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
        .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0)
    const contrast = (a: number[], b: number[]) => {
      const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
      return (hi + 0.05) / (lo + 0.05)
    }
    for (const isDark of [false, true]) {
      const colors = placeLabelColors(isDark)
      // the halo is the water as the map draws it
      const ratio = contrast(colors.water, colors.waterHalo)
      expect(ratio, isDark ? "dark" : "light").toBeGreaterThanOrEqual(3)
      expect(ratio, isDark ? "dark" : "light").toBeLessThan(5)
    }
  })

  test("labels never take the pointer, and draw over land", () => {
    for (const layer of layers(false)) {
      expect(layer.props.pickable).toBe(false)
      expect(layer.props.billboard).toBe(false)
      expect(layer.props.parameters).toMatchObject({ depthCompare: "always" })
    }
  })

  test("the glyph set covers every name, whichever are on screen", () => {
    const set = new Set(layers(false)[0].props.characterSet as string[])
    for (const place of places)
      for (const char of labelText(place)) expect(set, place.name).toContain(char)
  })

  test("settled names share a layer; a rank that is fading has its own", () => {
    expect(layers(false).map((layer) => layer.id)).toEqual([
      "place-labels-land",
      "place-labels-water",
    ])

    const zoom = RANK_MIN_ZOOM[3] + 0.25
    const fading = placeLabelLayers({
      places,
      selected: selectLabels(places, zoom),
      isDark: false,
      zoom,
    })
    const rank3 = fading.find((layer) => layer.id === "place-labels-water-3")!
    expect(rank3.props.opacity).toBeCloseTo(0.5)
    expect((rank3.props.data as Place[]).every((place) => place.rank === 3)).toBe(true)
    expect(fading.find((layer) => layer.id === "place-labels-water")!.props.opacity).toBe(1)
  })

  test("a map turned round keeps the names the right way up", () => {
    const angles = (bearing: number) =>
      layers(false, bearing).flatMap((layer) =>
        (layer.props.data as Place[]).map((place) =>
          (layer.props.getAngle as (place: Place) => number)(place)
        )
      )
    const north = angles(0)
    const south = angles(180)
    north.forEach((angle, i) => expect(south[i]).toBe(angle + 180))
    // and the layers are told, or deck.gl keeps the old angles
    const key = (bearing: number) =>
      layers(false, bearing).map((layer) => triggers(layer).getAngle)
    expect(key(180)).not.toEqual(key(0))
    expect(key(360)).toEqual(key(0))
  })
})

describe("a link that says where the map opens", () => {
  const view = (query: string) => linkedView(new URLSearchParams(query))

  test("lat, lng and zoom (site scale) give the camera", () => {
    expect(view("lat=47.62&lng=-122.94&zoom=11")).toEqual({
      latitude: 47.62,
      longitude: -122.94,
      zoom: 11,
    })
    expect(view("lat=47.62&lng=-122.94")?.zoom).toBeUndefined()
  })

  test("no camera, or one off the map, is ignored", () => {
    expect(view("")).toBeNull()
    expect(view("station=ADM001")).toBeNull()
    expect(view("lat=47.62")).toBeNull()
    expect(view("lat=abc&lng=-122.94")).toBeNull()
    expect(view("lat=10&lng=-122.94")).toBeNull()
  })

  test("the zoom is kept within the map's limits", () => {
    expect(view("lat=47.62&lng=-122.94&zoom=40")?.zoom).toBe(15)
    expect(view("lat=47.62&lng=-122.94&zoom=1")?.zoom).toBe(7)
  })
})
