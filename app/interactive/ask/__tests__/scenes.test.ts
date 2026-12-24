import { describe, expect, test } from "vitest"

import type { DrifterSet } from "@/components/forecast-movie/drifters"

import {
  boundsRound,
  circleRound,
  meansThePick,
  parseAnswer,
  pitchFor,
  upTo,
  watersNamedIn,
  withoutLinks,
} from "../scenes"
import { drifterSetAt, driftsOf, placeAt } from "../useScene"
import type { OceanWaters, Water } from "../waters"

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
  water("mud-small", "Mud Bay", 1),
  water("mud-large", "Mud Bay", 9),
  water("shelf", "Washington shelf"),
]
const waters = {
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

  test("can be a region, or one of two of the same name", () => {
    expect(watersNamedIn("How is Puget Sound?", waters)).toEqual([
      "main",
      "hood",
    ])
    expect(watersNamedIn("And Hood Canal?", waters)).toEqual(["hood"])
    expect(watersNamedIn("Mud Bay", waters)).toEqual(["mud-large"])
    expect(watersNamedIn("How is the Washington coast?", waters)).toEqual([
      "shelf",
    ])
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
      set,
      { layer: "drifters", waters: [] },
      waters,
      0.5 * HOUR,
      2 * HOUR
    )
    expect(drifts).toHaveLength(1)
    expect(drifts[0].hours).toEqual([-0.5, 0.5, 1.5])
    expect(placeAt(drifts[0], 0)[0]).toBeCloseTo(-121.5)
  })

  test("the longest is the one that travels furthest, not the first", () => {
    const two = {
      ...set,
      lon: [
        [-122, -122.1, -122.2, -122.3],
        [-122, -121, -122, -121],
      ],
      lat: [
        [47, 47, 47, 47],
        [47, 47, 47, 47],
      ],
    } as unknown as DrifterSet
    const drifts = driftsOf(
      two,
      { layer: "longest", waters: [] },
      waters,
      0,
      3 * HOUR
    )
    expect(drifts.map(({ path }) => path[1][0])).toEqual([-121])
  })

  test("are those of the coast for Willapa Bay, else Puget Sound's", () => {
    expect(drifterSetAt({ lat: 46.6, lng: -124, km: 20 })).toBe("wgh0")
    expect(drifterSetAt({ lat: 47.6, lng: -122.4, km: 5 })).toBe("PS")
  })
})
