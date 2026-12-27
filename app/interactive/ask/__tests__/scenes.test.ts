import { describe, expect, test, vi } from "vitest"

import type { DrifterSet } from "@/components/forecast-movie/drifters"

import {
  boundsRound,
  circleRound,
  isAboutAnother,
  meansThePick,
  namesOf,
  parseAnswer,
  pitchFor,
  tideIn,
  upTo,
  wantsDrifters,
  wantsSection,
  wantsTilt,
  watersNamedIn,
  withoutLinks,
  type River,
  type Scene,
} from "../scenes"
import { smoothPaths } from "../smoothDrifters"
import { driftsNear } from "../useExplore"
import { drifterSetAt, driftsOf, hoursOf, placeAt } from "../useScene"
import type { OceanWaters, Water } from "../waters"

vi.mock("@/app/interactive/landMask", async (original) => ({
  ...(await original<object>()),
  loadLandMask: () => Promise.resolve(null),
}))

/** East of 120.5 W is a water of its own */
const twoWaters = {
  grid: { regions: [], isTwo: true },
} as unknown as OceanWaters
vi.mock("@/lib/places/regions", async (original) => {
  const { regionAt, ...others } =
    await original<typeof import("@/lib/places/regions")>()
  return {
    ...others,
    regionAt: (...asked: Parameters<typeof regionAt>) =>
      "isTwo" in asked[0]
        ? { id: asked[1] > -120.5 ? "east" : "west" }
        : regionAt(...asked),
  }
})

const water = (id: string, name: string, cells = 1): Water => ({
  id,
  name,
  cells,
})
const named = [
  water("main", "Main Basin"),
  water("hood", "Hood Canal Water"),
  water("madison", "Port Madison"),
  water("madison-bay", "Port Madison Bay"),
  water("mud-small", "Mud Bay near Port Orchard", 1),
  water("mud-large", "Mud Bay near Boundary Bay", 9),
  water("shelf", "Washington shelf"),
]
const waters = {
  lands: [],
  byId: new Map(named.map((w) => [w.id, w])),
  grid: {
    regions: [
      { id: "main", name: "Main Basin", basin: "Main Basin" },
      { id: "hood", name: "Hood Canal Water", basin: "Hood Canal" },
    ],
  },
  shapes: [],
  borders: [],
} as unknown as OceanWaters

describe("answers", () => {
  test("are read as paragraphs, lists, bold and phrases", () => {
    expect(
      parseAnswer("**Fresh.** [A plume](#1) is out.\n\n- [**Salt**](#2) low")
    ).toEqual([
      {
        kind: "paragraph",
        spans: [
          { kind: "strong", text: "Fresh." },
          { kind: "text", text: " " },
          { kind: "scene", text: "A plume", id: 1 },
          { kind: "text", text: " is out." },
        ],
      },
      {
        kind: "item",
        spans: [
          { kind: "scene", text: "Salt", id: 2 },
          { kind: "text", text: " low" },
        ],
      },
    ])
    expect(withoutLinks("[A plume](#1) is out")).toBe("A plume is out")
  })

  test("never show half a mark while they are written", () => {
    const text = "See **this** and [a plume](#12) now"
    for (let length = 0; length <= text.length; length++) {
      const shown = parseAnswer(upTo(text, length))
        .flatMap(({ spans }) => spans)
        .map((span) => span.text)
        .join("")
      expect(shown).not.toMatch(/[[\]*#()]/)
    }
    expect(upTo(text, text.length)).toBe(text)
  })
})

describe("the waters a question names", () => {
  test("are the longest names, as whole words", () => {
    expect(watersNamedIn("What is in port madison bay?", waters)).toEqual([
      "madison-bay",
    ])
    expect(watersNamedIn("Is Port Madisonville nice?", waters)).toEqual([])
  })

  test("can be those round a place on land, which is no water itself", () => {
    const withLands = {
      ...waters,
      lands: [
        { name: "Orcas Island", waters: ["shelf", "gone"] },
        { name: "Hood Canal", waters: ["shelf"] },
        { name: "Shoreline", waters: ["shelf"], quiet: true },
      ],
    }
    const namedIn = (text: string) => watersNamedIn(text, withLands)
    expect(namedIn("Currents around orcas island")).toEqual(["shelf"])
    expect(namedIn("How is Hood Canal?")).toEqual(["hood"])
    expect(namedIn("Is the shoreline steep?")).toEqual([])
    expect(namesOf(withLands).map(([name]) => name)).not.toContain(
      "orcas island"
    )
  })

  test("can be a region, or one of two of the same name", () => {
    expect(watersNamedIn("How is Puget Sound?", waters)).toEqual([
      "main",
      "hood",
    ])
    expect(watersNamedIn("And Hood Canal?", waters)).toEqual(["hood"])
    expect(watersNamedIn("How is the Washington coast?", waters)).toEqual([
      "shelf",
    ])
  })

  test("a name that waters share means the one picked, or else all", () => {
    expect(watersNamedIn("How is mud bay?", waters)).toEqual([
      "mud-small",
      "mud-large",
    ])
    expect(watersNamedIn("How is mud bay?", waters, "mud-small")).toEqual([
      "mud-small",
    ])
    expect(watersNamedIn("Hood Canal", waters, "mud-small")).toEqual(["hood"])
    expect(
      watersNamedIn("Mud Bay near Boundary Bay", waters, "mud-small")
    ).toEqual(["mud-large"])
  })
})

describe("a question leaves the water picked", () => {
  const leaves = (question: string, picked: string) =>
    isAboutAnother(
      question,
      {
        ...waters,
        lands: [{ name: "Orcas Island", waters: ["shelf", "hood"] }],
      },
      picked
    )

  test.each([
    ["names another water", "How salty is Port Madison?"],
    ["names a place by other waters", "Currents around Orcas Island"],
    ["names the region it is only a part of", "How is Puget Sound?"],
    ["asks about all of them", "Which waters have the longest tracks?"],
    ["asks about others", "Is it warmer elsewhere?"],
  ])("when it %s", (_, question) => {
    expect(leaves(question, "main")).toBe(true)
  })

  test.each([
    ["names none", "What are the tides doing?", "main"],
    ["can be about one water too", "Where is it deepest?", "main"],
    ["asks what it reaches", "Which bays does it flow into?", "main"],
    ["names it", "How is Port Madison?", "madison"],
    ["names it among others", "Port Madison or Puget Sound?", "madison"],
    ["names it by what it shares", "How is Mud Bay?", "mud-small"],
    ["names a place beside it", "How is Orcas Island?", "hood"],
    ["compares it", "Is this bay saltier than Port Madison?", "main"],
  ])("but not when it %s", (_, question, picked) => {
    expect(leaves(question, picked)).toBe(false)
  })

  test("when it names a river that flows into another", () => {
    const rivers: River[] = [["Skagit River (north fork)", 48, -121]]
    const about = (picked: string) =>
      isAboutAnother(
        "Where does the Skagit River go?",
        { ...waters, grid: twoWaters.grid },
        picked,
        rivers
      )
    expect(about("east")).toBe(true)
    expect(about("west")).toBe(false)
  })
})

test("the water picked is meant only where the question says so", () => {
  for (const question of ["What lives here?", "Is this bay salty?"])
    expect(meansThePick(question)).toBe(true)
  for (const question of [
    "How are the San Juan Islands this afternoon?",
    "Is there a plume off the coast?",
  ])
    expect(meansThePick(question)).toBe(false)
})

test("a bay is seen tilted, a sea flat, both with room round them", () => {
  const bay = { west: -122.42, south: 47.58, east: -122.34, north: 47.63 }
  const round = boundsRound(circleRound(bay))
  expect(round.west).toBeLessThan(bay.west)
  expect(round.north).toBeGreaterThan(bay.north)
  expect(pitchFor(circleRound(bay))).toBeGreaterThan(0)
  expect(
    pitchFor(circleRound({ west: -126, south: 46, east: -124, north: 48.5 }))
  ).toBe(0)
})

describe("drifters", () => {
  const HOUR = 3_600_000
  const set = {
    times: [0, HOUR, 2 * HOUR, 3 * HOUR],
    lon: [
      [-122, -121, -120, -119],
      [-122, NaN, NaN, NaN],
    ],
    lat: [
      [47, 47, 47, 47],
      [47, NaN, NaN, NaN],
    ],
  } as unknown as DrifterSet

  test("have a way through the hours asked for, unless they have stopped", () => {
    const drifts = driftsOf(
      hoursOf(set, 0.5 * HOUR, 2 * HOUR),
      { layer: "drifters", waters: [] },
      waters
    )
    expect(drifts).toHaveLength(1)
    expect(drifts[0].hours).toEqual([-0.5, 0.5, 1.5])
    expect(placeAt(drifts[0], 0)[0]).toBeCloseTo(-121.5)
  })

  test("of a water that none start in are those that come in, from there on", () => {
    const { drifts, all } = {
      drifts: driftsOf(
        hoursOf(set, 0, 3 * HOUR),
        { layer: "drifters", waters: ["east"] },
        twoWaters
      ),
      all: driftsOf(
        hoursOf(set, 0, 3 * HOUR),
        { layer: "arriving", waters: ["east"] },
        twoWaters
      ),
    }
    expect(drifts.map(({ hours }) => hours)).toEqual([[2, 3]])
    expect(drifts[0].path[0]).toEqual([-120, 47])
    // Where they come from is seen when that is what is asked
    expect(all.map(({ hours }) => hours)).toEqual([[0, 1, 2, 3]])
  })

  test("that end up in a water are only those there at the end", () => {
    const into = { water: "East", waters: ["east"] }
    const ending = (hours: number) =>
      driftsOf(
        hoursOf(set, 0, hours * HOUR),
        { layer: "drifters", waters: ["west"], into },
        twoWaters
      )
    expect(ending(3).map(({ path }) => path.at(-1))).toEqual([[-119, 47]])
    // It is not there yet, and those that come in later do not stand in
    expect(ending(1)).toEqual([])
  })

  test("near a spot are those in the ring, or the nearest few, never far ones", () => {
    // About 75 m apart, and one 75 km off
    const starts = [...Array(9).keys()]
      .map((i) => -122.4 + i * 0.001)
      .concat(-121.4)
    const within = hoursOf(
      {
        times: [0, HOUR],
        lon: starts.map((lng) => Float32Array.of(lng, lng)),
        lat: starts.map(() => Float32Array.of(47.6, 47.7)),
      },
      0,
      HOUR
    )
    const near = (radiusMeters: number, lng = -122.4) =>
      driftsNear(
        within,
        { lat: 47.6, lng, water: "Elliott Bay", radiusMeters },
        null
      ).map(({ path }) => Number(path[0][0].toFixed(3)))
    expect(near(490)).toEqual(
      starts.slice(0, 7).map((lng) => Number(lng.toFixed(3)))
    )
    expect(near(130)).toHaveLength(5)
    expect(near(490, -123.4)).toEqual([])
  })

  test("curve between the hours, and pass through the point of each", async () => {
    const corner: [number, number][] = [
      [-122, 47],
      [-121.9, 47],
      [-121.9, 47.1],
    ]
    const [{ path, hours }] = await smoothPaths([corner], [0, 1, 2])
    expect(hours).toHaveLength(21)
    expect(hours[5]).toBeCloseTo(0.5)
    expect(path[10][0]).toBeCloseTo(-121.9)
    expect(path[20][1]).toBeCloseTo(47.1)
    // Off the straight line from hour to hour
    expect(Math.abs(path[5][1] - 47)).toBeGreaterThan(0.001)
  })

  test("are those of the coast for Willapa Bay, else Puget Sound's", () => {
    expect(drifterSetAt({ lat: 46.6, lng: -124, km: 20 })).toBe("wgh0")
    expect(drifterSetAt({ lat: 47.6, lng: -122.4, km: 5 })).toBe("PS")
    // The Washington shelf, and the Strait of Juan de Fuca
    expect(drifterSetAt({ lat: 47.35, lng: -125, km: 130 })).toBe("wgh0")
    expect(drifterSetAt({ lat: 48.35, lng: -123.7, km: 80 })).toBe("PS")
  })
})

describe("the tide in another water", () => {
  const tide = {
    key: "1-1",
    id: 1,
    layer: "tide",
    water: "Elliott Bay",
    waters: ["a"],
    from: "2026-01-01T00:00:00Z",
    to: "2026-01-01T12:00:00Z",
    tide: { where: "Elliott Bay", start: "2026-01-01T00:00:00Z", metres: [1] },
  } as Scene
  const bay = { id: "a", name: "Elliott Bay", cells: 1 }
  const sound = { id: "b", name: "Central Puget Sound", cells: 1 }

  test("has the same hours, but not the first one's levels", () => {
    const { from, to } = tide
    const next = tideIn(tide, sound)
    expect(next).toMatchObject({ water: sound.name, waters: ["b"], from, to })
    expect(next?.tide).toBeUndefined()
    expect(next?.key).not.toBe(tide.key)
  })
  test("is not another for its own water, the whole map or other data", () => {
    expect(tideIn(tide, bay)).toBeNull()
    expect(tideIn({ ...tide, waters: [] }, sound)).toBeNull()
    expect(tideIn({ ...tide, layer: "temp" }, sound)).toBeNull()
  })
})

test("a question tells whether its answer is a cross-section", () => {
  for (const question of [
    "Is Hood Canal layered?",
    "Show a cross section of the strait",
    "How deep does the fresh water go in Bellingham Bay?",
    "How does oxygen change with depth?",
  ])
    expect(wantsSection(question), question).toBe(true)
  for (const question of ["How deep is Hood Canal?", "How warm is it?"])
    expect(wantsSection(question), question).toBe(false)
})

test("a question tells whether its answer is seen tilted, or is of drifters", () => {
  for (const question of [
    "When is high tide in Elliott Bay?",
    "How deep is Hood Canal?",
    "Oxygen at the bottom of Hood Canal",
  ])
    expect(wantsTilt(question)).toBe(true)
  expect(wantsTilt("How warm is Hood Canal?")).toBe(false)
  expect(wantsDrifters("Where does water from Elliott Bay go?")).toBe(true)
  expect(wantsDrifters("Show drifters in Elliott Bay")).toBe(true)
  expect(wantsDrifters("Where is Elliott Bay warmest?")).toBe(false)
})
