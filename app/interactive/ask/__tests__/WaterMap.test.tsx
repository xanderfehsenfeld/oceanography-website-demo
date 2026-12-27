import type { ReactNode } from "react"
import type { Layer } from "@deck.gl/core"
import { cleanup, render } from "@testing-library/react"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import { hold } from "@/lib/ocean/held"

import type { ShownBuoys } from "../buoys"
import { SceneContext } from "../SceneContext"
import type { Circle, Scene } from "../scenes"
import type { useScene } from "../useScene"
import WaterMap from "../WaterMap"
import type { OceanWaters, Ring } from "../waters"

/** What the map is given to draw: jsdom has no WebGL */
let layers: (view: object) => Layer[]
let focus: { key: string; pitch?: number } | null
let showOverlay = false
vi.mock("@/components/map/deck/deck-map", () => ({
  default: (props: {
    layers: typeof layers
    focus: typeof focus
    overlay: (view: object) => ReactNode
  }) => {
    layers = props.layers
    focus = props.focus
    const viewport = { width: 500, zoom: 9, project: () => [9, 9] }
    return showOverlay ? props.overlay({ viewport }) : null
  },
  DEFAULT_3D_PITCH: 45,
  SEA_MASK_ID: "sea",
  SEA_LEVEL_OVERLAY: {},
}))
const LIFT = 5000
vi.mock("@/components/map/deck/height-layer", () => ({
  heightLayer: ({ id }: { id: string }) => ({ id }),
  // The sea is west of 0; the bay's outline goes on inland
  raisedBy: () => ({ liftAt: (lng: number) => (lng < 0 ? LIFT : 0), top: 1 }),
}))

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const none = () => undefined
const NOTHING = {
  shown: null,
  show: none,
  peek: none,
  point: none,
  find: null,
  visit: none,
  pointBuoy: none,
  keepBuoy: none,
  toggleBuoy: none,
}

const bay = { id: "a", name: "Bay", cells: 100 }
const sea = { id: "b", name: "Sea", cells: 1000 }
const ring: Ring = [
  [-1, 0],
  [1, 0],
  [1, 1],
  [-1, 1],
]
const waters = {
  shapes: [{ water: bay, polygon: [ring] }],
  borders: [{ between: [bay, sea], path: [ring[3], ring[0]] }],
  byId: new Map(),
} as unknown as OceanWaters

const show = (scene: Partial<Scene>, stage: object) => {
  render(
    <WaterMap
      waters={waters}
      plumes={[]}
      picked={bay}
      onPick={() => undefined}
      pointed={null}
      controls={null}
      landPanels={[]}
      switches={[]}
      scene={
        { key: "1", id: 1, water: "Bay", waters: ["a"], ...scene } as Scene
      }
      isPeek={false}
      isArriving={false}
      staysPut
      stage={
        {
          map: null,
          heights: null,
          area: null,
          depth: null,
          ...stage,
        } as unknown as ReturnType<typeof useScene>
      }
    />
  )
  const drawn = layers({ viewState: { zoom: 9 }, isDark: false })
  return Object.fromEntries(drawn.map((layer) => [layer.id, layer.props]))
}
const values = hold(new Float32Array(1))

test("the water picked is outlined on top of the raised sea", () => {
  const drawn = show(
    { layer: "tide" },
    { map: { values, valuesNext: values, within: null }, heights: { base: 0 } }
  )
  const border = drawn["water-picked-border"] as never as {
    data: { path: number[][] }[]
    parameters: object
  }
  expect(border.data[0].path).toEqual([
    [-1, 1, LIFT],
    [-1, 0, LIFT],
  ])
  // Or the raised sea would hide it
  expect(border.parameters).toMatchObject({ depthCompare: "always" })
  const shore = drawn["water-picked-shore"] as never as {
    data: { polygon: number[][][] }[]
  }
  expect(shore.data[0].polygon[0].map(([, , z]) => z)).toEqual(
    ring.map(() => LIFT)
  )
})

test("and on the map itself where nothing is raised", () => {
  const { data } = show({ layer: "temp" }, {})[
    "water-picked-border"
  ] as never as { data: { path: Ring }[] }
  expect(data[0].path).toEqual([ring[3], ring[0]])
})

/** Where the camera is sent, for one scene after another */
const flights = (
  ...steps: {
    scene: Partial<Scene>
    area: Circle
    isArriving?: boolean
  }[]
) => {
  const map = ({ scene, area, isArriving = false }: (typeof steps)[number]) => (
    <WaterMap
      waters={waters}
      plumes={[]}
      picked={null}
      onPick={() => undefined}
      pointed={null}
      controls={null}
      landPanels={[]}
      switches={[]}
      scene={{ id: 1, water: "Bay", waters: ["a"], ...scene } as Scene}
      isPeek={false}
      isArriving={isArriving}
      staysPut
      stage={
        {
          map: null,
          heights: null,
          area,
          depth: null,
        } as unknown as ReturnType<typeof useScene>
      }
    />
  )
  const { rerender } = render(map(steps[0]))
  return steps.map((step) => {
    rerender(map(step))
    return focus
  })
}
const BAY = { lat: 47.6, lng: -122.4, km: 10 }
const SEA = { lat: 47.7, lng: -124.6, km: 200 }
const question = { key: "q", layer: "place", isAsked: true } as const

test("the camera moves once for a question and its answer", () => {
  const [asked, ...then] = flights(
    { scene: question, area: BAY },
    // The same water, then a draft about more than it
    { scene: { key: "1", layer: "tide" }, area: BAY, isArriving: true },
    {
      scene: { key: "2", layer: "temp", waters: ["a", "b"] },
      area: { ...BAY, lat: 47.62, km: 12 },
      isArriving: true,
    }
  )
  expect(asked).not.toBeNull()
  for (const focus of then) expect(focus).toEqual(asked)
})

test("a question about the tide of a large water tilts the map at once", () => {
  const [asked, answered] = flights(
    { scene: { ...question, isTilted: true }, area: SEA },
    { scene: { key: "1", layer: "tide" }, area: SEA, isArriving: true }
  )
  expect(asked?.pitch).toBeGreaterThan(0)
  expect(answered).toEqual(asked)
})

test("the camera waits for the answer where only that says where to look", () => {
  const [asked, answered] = flights(
    { scene: { ...question, isWaiting: true }, area: BAY },
    { scene: { key: "1", layer: "drifters" }, area: SEA, isArriving: true }
  )
  expect(asked).toBeNull()
  expect(answered).not.toBeNull()
})

test("it goes on to an answer that is out of view, and to a phrase clicked", () => {
  const wider = { ...BAY, km: 13 }
  const temp = { key: "1", layer: "temp" } as const
  // It reaches into what is seen, but most of it is beside the map
  const beside = { lat: 47.7, lng: -122.4, km: 50 }
  const [asked, arrived, clicked, away, further] = flights(
    { scene: question, area: BAY },
    { scene: temp, area: wider, isArriving: true },
    { scene: temp, area: wider },
    { scene: { key: "2", layer: "temp" }, area: SEA, isArriving: true },
    { scene: { key: "3", layer: "temp" }, area: beside, isArriving: true }
  )
  expect(arrived).toEqual(asked)
  expect(clicked?.key).not.toBe(asked?.key)
  expect(away?.key).not.toBe(clicked?.key)
  expect(further?.key).not.toBe(away?.key)
})

test("the camera looks at a cross-section from its side, with north behind", () => {
  const line: [number, number][] = [
    [0.5, -0.5],
    [0.5, 0.5],
  ]
  const [flight] = flights({
    scene: { layer: "section", line, ends: ["West", "East"] },
    area: { lat: 0.5, lng: 0, km: 60 },
    isArriving: true,
  })
  expect(flight).toMatchObject({
    points: [
      [-0.5, 0.5],
      [0.5, 0.5],
    ],
    pitch: 58,
  })
  expect(
    Math.abs((flight as unknown as { bearing: number }).bearing)
  ).toBeLessThan(1)
})

test("it goes to a buoy that is out of view, and back with a click", () => {
  const map = (scene: Partial<Scene>, isArriving = false) => (
    <SceneContext value={{ ...NOTHING, buoys }}>
      <WaterMap
        waters={waters}
        plumes={[]}
        picked={null}
        onPick={() => undefined}
        pointed={null}
        controls={null}
        landPanels={[]}
        switches={[]}
        scene={{ id: 1, water: "Bay", waters: ["a"], ...scene } as Scene}
        isPeek={false}
        isArriving={isArriving}
        staysPut
        stage={
          {
            map: null,
            heights: null,
            area: BAY,
            depth: null,
          } as unknown as ReturnType<typeof useScene>
        }
      />
    </SceneContext>
  )
  let buoys: ShownBuoys = { seen: [], pointed: null, open: null }
  const temp = { key: "1", layer: "temp" } as const
  // The camera went there for the question, and stayed for the answer
  const { rerender } = render(map(question))
  rerender(map(temp, true))
  const before = focus
  const buoy = {
    name: "Far buoy",
    lat: 46,
    lng: -124,
    at: "2026-12-26T20:00:00Z",
    values: [],
  }
  buoys = { seen: [buoy], pointed: null, open: buoy }
  document.elementFromPoint = () => null
  showOverlay = true
  rerender(map(temp, true))
  expect(focus?.key).toBe("buoy-Far buoy")
  expect(focus?.pitch).toBe(before?.pitch)
  // More of the same scene does not take it away again
  rerender(map(temp, true))
  expect(focus?.key).toBe("buoy-Far buoy")
  rerender(map({ key: "2", layer: "salt" }))
  expect(focus?.key).toBe(before?.key)
  showOverlay = false
})
