import type { ReactNode } from "react"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react"
import { http, HttpResponse } from "msw"
import { setupServer } from "msw/node"
import { SWRConfig } from "swr"
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest"

import AskExplorer from "../AskExplorer"
import type { Scene } from "../scenes"
import type { Water } from "../waters"

const bay = { id: "a", name: "Elliott Bay", cells: 100 }
const sound = { id: "b", name: "Central Puget Sound", cells: 1000 }

// jsdom has no WebGL: the map is a button for each water, and what it shows
vi.mock("next/dynamic", () => ({
  default:
    () =>
    ({
      scene,
      isPeek,
      picked,
      onPick,
      sidePanel,
      footer,
    }: {
      scene: Scene | null
      isPeek: boolean
      picked: Water | null
      onPick: (water: Water, at: object) => void
      sidePanel?: ReactNode
      footer?: ReactNode
    }) => (
      <>
        <p data-testid="scene">{scene && `${scene.layer}: ${scene.water}`}</p>
        <p data-testid="camera">{isPeek ? "stays" : "goes there"}</p>
        <p data-testid="picked">{picked?.name}</p>
        {[bay, sound].map((water) => (
          <button
            key={water.id}
            onClick={() => onPick(water, { lng: 0, lat: 0, depth: null })}
          >
            Tap {water.name}
          </button>
        ))}
        {sidePanel}
        {footer}
      </>
    ),
}))
vi.mock("@/app/interactive/ocean/_shared/ExplorerLayout", () => ({
  default: ({ map }: { map: ReactNode }) => map,
}))
vi.mock("../waters", async (original) => ({
  ...(await original<object>()),
  fetchWaters: () =>
    Promise.resolve({
      lands: [],
      grid: { regions: [] },
      byId: new Map([bay, sound].map((water) => [water.id, water])),
      shapes: [],
      borders: [],
    }),
  fetchPlumes: () => Promise.resolve({ plumes: [] }),
}))
vi.mock("../useScene", async (original) => ({
  ...(await original<object>()),
  useScene: () => ({ driftHours: null, span: 0, from: null, time: null }),
}))

const answerWith = (layer: string) =>
  http.post("/api/ask", () =>
    HttpResponse.text(
      [
        { scene: { id: 1, layer, water: bay.name, waters: [bay.id] } },
        { scene: { id: 2, layer: "oxygen", water: sound.name, waters: ["b"] } },
        { text: `[Here](#1), in ${bay.name}, and [there](#2).` },
        { done: true },
      ]
        .map((event) => JSON.stringify(event))
        .join("\n"),
      { headers: { "Content-Type": "application/x-ndjson" } }
    )
  )
const server = setupServer(
  http.get("/api/ask", () => HttpResponse.json({ enabled: true }))
)

const cache = new Map()
let isWide = true
beforeAll(() => {
  server.listen()
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe = vi.fn()
      disconnect = vi.fn()
    }
  )
  vi.stubGlobal("matchMedia", () => ({
    matches: isWide,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  Element.prototype.scrollIntoView = vi.fn()
})
afterEach(() => {
  cleanup()
  cache.clear()
  server.resetHandlers()
})
afterAll(() => {
  server.close()
  vi.unstubAllGlobals()
})

async function askAbout(layer: string) {
  server.use(answerWith(layer))
  render(
    <SWRConfig value={{ provider: () => cache }}>
      <AskExplorer>{null}</AskExplorer>
    </SWRConfig>
  )
  fireEvent.change(await screen.findByLabelText("Your question"), {
    target: { value: "How is it?" },
  })
  fireEvent.click(screen.getByRole("button", { name: "Ask" }))
  await waitFor(() => shows(`${layer}: Elliott Bay`))
}
const shows = (scene: string) =>
  expect(screen.getByTestId("scene").textContent).toBe(scene)
const tap = ({ name }: Water) =>
  fireEvent.click(screen.getByText(`Tap ${name}`))

test.each([
  ["a wide window", true],
  ["a phone", false],
])("the tide goes to the water that is picked, on %s", async (_, wide) => {
  isWide = wide
  await askAbout("tide")
  const camera = screen.getByTestId("camera")
  expect(camera.textContent).toBe("goes there")
  tap(sound)
  shows("tide: Central Puget Sound")
  // Picked on the map, where the reader finds their own way
  expect(camera.textContent).toBe("stays")
  expect(screen.getByTestId("picked").textContent).toBe(sound.name)
  tap(bay)
  shows("tide: Elliott Bay")
})

test("a water named in an answer is picked by a click on its name", async () => {
  isWide = true
  await askAbout("temp")
  const name = await screen.findByRole("button", { name: bay.name })
  tap(sound)
  fireEvent.click(name)
  shows("place: Elliott Bay")
  expect(screen.getByTestId("picked").textContent).toBe(bay.name)
  // So the next question is about it
  let context: unknown
  server.use(
    http.post("/api/ask", async ({ request }) => {
      context = ((await request.json()) as { context: unknown }).context
      return HttpResponse.json({ error: "Enough" }, { status: 500 })
    })
  )
  fireEvent.change(screen.getByLabelText("Your question"), {
    target: { value: "How warm is it here?" },
  })
  fireEvent.click(screen.getByRole("button", { name: "Ask" }))
  await waitFor(() => expect(context).toContain(`picked ${bay.name}`))
})

test("the water picked is let go by a question about another", async () => {
  isWide = true
  await askAbout("temp")
  const contexts: string[] = []
  server.use(
    http.post("/api/ask", async ({ request }) => {
      contexts.push(((await request.json()) as { context: string }).context)
      return HttpResponse.json({ error: "Enough" }, { status: 500 })
    })
  )
  const ask = async (question: string) => {
    const before = contexts.length
    fireEvent.change(screen.getByLabelText("Your question"), {
      target: { value: question },
    })
    fireEvent.click(await screen.findByRole("button", { name: "Ask" }))
    await waitFor(() => expect(contexts).toHaveLength(before + 1))
  }
  tap(bay)
  await ask("What are the tides doing?")
  expect(contexts.at(-1)).toContain(`picked ${bay.name}`)
  expect(screen.getByTestId("picked").textContent).toBe(bay.name)

  await ask(`How salty is ${sound.name}?`)
  expect(contexts.at(-1)).toBe("")
  expect(screen.getByTestId("picked").textContent).toBe("")
  expect(screen.queryByRole("button", { name: /let go/ })).toBeNull()

  tap(bay)
  await ask("Which waters are the warmest?")
  expect(contexts.at(-1)).toBe("")
  expect(screen.getByTestId("picked").textContent).toBe("")
})

test("the model's grid is also shown in the waters that are picked", async () => {
  isWide = true
  await askAbout("grid")
  tap(bay)
  shows("grid: Elliott Bay")
  tap(sound)
  shows("grid: Elliott Bay and Central Puget Sound")
  expect(screen.getByTestId("camera").textContent).toBe("stays")
  // Letting go of it gives back what the answer showed
  fireEvent.click(screen.getByRole("button", { name: /let go/ }))
  shows("grid: Elliott Bay")
  expect(screen.getByTestId("camera").textContent).toBe("stays")
})

test("other data stays when a water is picked", async () => {
  isWide = true
  await askAbout("temp")
  tap(sound)
  shows("temp: Elliott Bay")
})

test("a phrase is shown while it is pointed at, then the one picked again", async () => {
  isWide = true
  await askAbout("temp")
  const here = await screen.findByRole("button", { name: "Here" })
  const there = await screen.findByRole("button", { name: "there" })
  const move = (type: string, phrase: HTMLElement) =>
    fireEvent(
      phrase,
      Object.assign(new MouseEvent(type, { bubbles: true }), {
        pointerType: "mouse",
      })
    )
  const isPicked = (phrase: HTMLElement) => phrase.getAttribute("aria-pressed")

  move("pointerover", there)
  await waitFor(() => shows("oxygen: Central Puget Sound"))
  expect(screen.getByTestId("camera").textContent).toBe("stays")
  expect(isPicked(here)).toBe("true")
  move("pointerout", there)
  shows("temp: Elliott Bay")

  // A click keeps it
  move("pointerover", there)
  fireEvent.click(there)
  move("pointerout", there)
  shows("oxygen: Central Puget Sound")
  expect(isPicked(there)).toBe("true")
  move("pointerover", here)
  await waitFor(() => shows("temp: Elliott Bay"))
  move("pointerout", here)
  shows("oxygen: Central Puget Sound")
})
