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
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest"

import { AskAnswers, AskDock, AskProvider } from "../AskChat"
import { SceneContext } from "../SceneContext"
import type { Scene } from "../scenes"

interface Sent {
  messages: { role: string; text: string }[]
  context: string
}
let sent: Sent[] = []
let hasMouse = true
const server = setupServer()

beforeAll(() => {
  server.listen()
})
beforeEach(() => {
  sent = []
  hasMouse = true
  // jsdom has none
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe = vi.fn()
      disconnect = vi.fn()
    }
  )
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: hasMouse && query === "(pointer: fine)",
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  server.use(http.get("/api/ask", () => HttpResponse.json({ enabled: true })))
})
afterEach(() => {
  cleanup()
  server.resetHandlers()
})
afterAll(() => {
  server.close()
  vi.unstubAllGlobals()
})

const cache = new Map()
const chat = (water: string | null = null, context = "") => (
  <SWRConfig value={{ provider: () => cache }}>
    <AskProvider contextFor={() => context}>
      <AskAnswers />
      <AskDock water={water} />
    </AskProvider>
  </SWRConfig>
)
beforeEach(() => cache.clear())

const answers = (reply: (count: number) => Response) =>
  server.use(
    http.post("/api/ask", async ({ request }) => {
      sent.push((await request.json()) as Sent)
      return reply(sent.length)
    })
  )

/** An answer is typed out: each word is an element of its own */
/** An answer is typed out, which takes a second or more */
const TYPING = { timeout: 4000 }
const typed = (text: string) => (_: string, element: Element | null) =>
  element?.tagName === "P" && element.textContent === text

async function ask(text: string) {
  const input = await screen.findByLabelText("Your question")
  fireEvent.change(input, { target: { value: text } })
  fireEvent.click(await screen.findByRole("button", { name: "Ask" }))
}

describe("AskChat", () => {
  test("sends the conversation with the water picked at the time", async () => {
    answers((count) =>
      HttpResponse.json({
        answer: `Answer ${count}`,
        tools: [{ name: "find_place", arguments: { name: "Hood Canal" } }],
      })
    )
    const { rerender } = render(chat())
    await ask("First?")
    await screen.findByText(typed("Answer 1"), {}, TYPING)
    screen.getByText("Place names (name Hood Canal)")

    rerender(chat("Dabob Bay", "About Dabob Bay"))
    const input = screen.getByLabelText("Your question")
    fireEvent.change(input, { target: { value: "is there" } })
    fireEvent.keyDown(input, { key: "Tab" })
    fireEvent.click(screen.getByRole("button", { name: "Ask" }))
    await screen.findByText(typed("Answer 2"), {}, TYPING)
    fireEvent.click(screen.getByText("Clear"))
    expect(screen.queryByText(typed("Answer 2"))).toBeNull()
    expect(sent.map(({ context }) => context)).toEqual(["", "About Dabob Bay"])
    expect(sent[1].messages).toEqual([
      { role: "user", text: "First?" },
      { role: "assistant", text: "Answer 1" },
      {
        role: "user",
        text: "Is there a river plume in Dabob Bay?",
      },
    ])
  })

  test("links once to each line of code an answer rests on", async () => {
    const source = { title: "Rivers bring it", url: "https://github.com/x#L1" }
    const other = { title: "Algae use it", url: "https://github.com/x#L2" }
    const events = [
      { sources: [source] },
      { sources: [source, other] },
      { text: "So." },
      { done: true },
    ]
    answers(
      () =>
        new HttpResponse(
          events.map((event) => `${JSON.stringify(event)}\n`).join(""),
          { headers: { "Content-Type": "application/x-ndjson" } }
        )
    )
    render(chat())
    await ask("How is nitrate calculated?")
    await screen.findByText("In the code", {}, TYPING)
    const links = screen.getAllByRole<HTMLAnchorElement>("link", {
      name: /it$/,
      hidden: true,
    })
    expect(links.map(({ href }) => href)).toEqual([source.url, other.url])
  })

  test("is ready to be typed in, but not on a touch screen", async () => {
    render(chat())
    const input = await screen.findByLabelText("Your question")
    expect(document.activeElement).toBe(input)
    cleanup()

    hasMouse = false
    render(chat())
    await screen.findByLabelText("Your question")
    expect(document.activeElement).toBe(document.body)
  })

  test("completes what is typed, until it is told not to", async () => {
    render(chat("Dabob Bay"))
    const input =
      await screen.findByLabelText<HTMLTextAreaElement>("Your question")
    const hint = () => screen.queryByText(/^Suggestion:/)?.textContent
    expect(hint()).toBeUndefined()
    fireEvent.change(input, { target: { value: "what is d" } })
    expect(hint()).toContain("What is Dabob Bay like right now?")

    // Tab is the browser's again once there is nothing to complete
    fireEvent.keyDown(input, { key: "Escape" })
    expect(hint()).toBeUndefined()
    expect(fireEvent.keyDown(input, { key: "Tab" })).toBe(true)

    fireEvent.change(input, { target: { value: "Which rivers" } })
    // Not from the middle of the text, where the arrow moves the caret
    input.setSelectionRange(3, 3)
    fireEvent.keyDown(input, { key: "ArrowRight" })
    expect(input.value).toBe("Which rivers")
    input.setSelectionRange(12, 12)
    fireEvent.keyDown(input, { key: "ArrowRight" })
    expect(input.value).toBe("Which rivers feed Budd Inlet?")
    expect(hint()).toBeUndefined()
  })

  test("says what went wrong, asks again, and leaves the failure out", async () => {
    answers((count) =>
      count === 1
        ? HttpResponse.json({ error: "Try again tomorrow." }, { status: 429 })
        : HttpResponse.json({ answer: `Answer ${count}`, tools: [] })
    )
    render(chat())
    await ask("First?")
    await screen.findByText("Try again tomorrow.")
    await ask("Second?")
    await screen.findByText(typed("Answer 2"), {}, TYPING)
    expect(sent[1].messages).toEqual([{ role: "user", text: "Second?" }])
  })

  const stream = (...events: object[]) =>
    new HttpResponse(events.map((e) => `${JSON.stringify(e)}\n`).join(""), {
      headers: { "Content-Type": "application/x-ndjson" },
    })
  const plume = { id: 1, layer: "plumes", water: "Elliott Bay", waters: ["a"] }
  const tide = { id: 2, layer: "tide", water: "Elliott Bay", waters: ["a"] }

  test("shows an answer's first scene, and another when its phrase is clicked", async () => {
    answers(() =>
      stream(
        { tool: { name: "water_report", arguments: { water: "Elliott Bay" } } },
        { text: "Let me see" },
        { reset: true },
        { scene: plume },
        { text: "[A plume](#1) is out, " },
        { scene: tide },
        { text: "and [the tide falls](#2) in Puget Sound." },
        { done: true }
      )
    )
    const onScene = vi.fn<(scene: Scene | null) => void>()
    const onQuestion = vi.fn<(text: string) => void>()
    const show = vi.fn<(scene: Scene) => void>()
    const peek = vi.fn<(scene: Scene | null) => void>()
    const point = vi.fn()
    const visit = vi.fn()
    const place = { waters: ["a", "b"], rivers: [] }
    render(
      <SWRConfig value={{ provider: () => cache }}>
        <AskProvider
          contextFor={() => ""}
          onScene={onScene}
          onQuestion={onQuestion}
        >
          <SceneContext
            value={{
              shown: null,
              show,
              peek,
              point,
              visit,
              buoys: { seen: [], pointed: null, open: null },
              pointBuoy: vi.fn(),
              keepBuoy: vi.fn(),
              toggleBuoy: vi.fn(),
              find: (text) =>
                text.split(/(Puget Sound)/).map((piece) => ({
                  text: piece,
                  place: piece === "Puget Sound" ? place : null,
                })),
            }}
          >
            <AskAnswers />
            <AskDock water={null} />
          </SceneContext>
        </AskProvider>
      </SWRConfig>
    )
    await ask("How is it?")
    await screen.findByText(
      typed("A plume is out, and the tide falls in Puget Sound."),
      {},
      TYPING
    )
    expect(onQuestion).toHaveBeenCalledWith("How is it?")
    expect(onScene).toHaveBeenCalledOnce()
    expect(onScene.mock.calls[0][0]).toMatchObject(plume)
    const phrase = screen.getByRole("button", { name: "the tide falls" })
    // Pointed at, it is shown without the camera going there
    const over = new MouseEvent("pointerover", { bubbles: true })
    fireEvent(phrase, Object.assign(over, { pointerType: "mouse" }))
    await waitFor(() => expect(peek.mock.calls[0]?.[0]).toMatchObject(tide))
    expect(show).not.toHaveBeenCalled()
    fireEvent.click(phrase)
    expect(show.mock.calls[0][0]).toMatchObject(tide)

    const name = screen.getByRole("button", { name: "Puget Sound" })
    fireEvent.pointerEnter(name)
    expect(point).toHaveBeenLastCalledWith(place)
    fireEvent.pointerLeave(name)
    expect(point).toHaveBeenLastCalledWith(null)
    fireEvent.click(name)
    expect(visit).toHaveBeenCalledWith("Puget Sound", place)
  })

  test("a place where drifters end up shows those, and never opens the answer", async () => {
    const drifters = { ...plume, id: 1, layer: "drifters" }
    const into = { water: "Admiralty Inlet", waters: ["b"] }
    answers(() =>
      stream(
        { scene: { ...drifters, id: 2, into } },
        { text: "[Admiralty Inlet (25)](#2) has some. " },
        { scene: drifters },
        { text: "[Most are here](#1)." },
        { done: true }
      )
    )
    const onScene = vi.fn<(scene: Scene | null) => void>()
    render(
      <SWRConfig value={{ provider: () => cache }}>
        <AskProvider contextFor={() => ""} onScene={onScene}>
          <AskAnswers />
          <AskDock water={null} />
        </AskProvider>
      </SWRConfig>
    )
    await ask("Where are the drifters?")
    await screen.findByRole("button", { name: "Most are here" }, TYPING)
    expect(onScene).toHaveBeenCalledOnce()
    expect(onScene.mock.calls[0][0]).toMatchObject({ id: 1 })
    expect(
      screen.getByRole("button", { name: "Admiralty Inlet (25)" })
    ).toBeTruthy()
  })

  test("a draft that does not count leaves nothing on the map", async () => {
    const onScene = vi.fn<(scene: Scene | null) => void>()
    render(
      <SWRConfig value={{ provider: () => cache }}>
        <AskProvider contextFor={() => ""} onScene={onScene}>
          <AskAnswers />
          <AskDock water={null} />
        </AskProvider>
      </SWRConfig>
    )
    const count = sent.length
    answers(() =>
      sent.length === count + 1
        ? stream(
            { scene: plume },
            { text: "[A plume](#1) is out." },
            { reset: true },
            { scene: { ...tide, id: 1 } },
            { text: "[The tide](#1) falls." },
            { done: true }
          )
        : stream(
            { scene: plume },
            { text: "[A plume](#1) is out." },
            { reset: true },
            { text: "Nothing to show." },
            { done: true }
          )
    )
    await ask("How is it?")
    await screen.findByText(typed("The tide falls."), {}, TYPING)
    const [[draft], [real]] = onScene.mock.calls
    expect(real).toMatchObject({ layer: tide.layer })
    expect(real?.key).not.toBe(draft?.key)

    await ask("And now?")
    await screen.findByText(typed("Nothing to show."), {}, TYPING)
    expect(onScene).toHaveBeenLastCalledWith(null)
  })

  test("a few words are shown, and kept, as the question they ask", async () => {
    const full = "What are the tides doing in Budd Inlet?"
    answers((n) =>
      n === 1
        ? stream({ question: full }, { text: "They rise." }, { done: true })
        : stream({ text: "They fall." }, { done: true })
    )
    render(chat())
    await ask("tides")
    await screen.findByText(typed("They rise."), {}, TYPING)
    expect(screen.getByText(full)).toBeTruthy()
    expect(screen.queryByText("tides")).toBeNull()
    await ask("And tomorrow?")
    await screen.findByText(typed("They fall."), {}, TYPING)
    expect(JSON.stringify(sent.at(-1))).toContain(full)
  })

  test("a question back is answered with one of its choices", async () => {
    answers((n) =>
      n === 1
        ? stream(
            { text: "Which Mud Bay do you mean?" },
            {
              choices: [
                "Mud Bay near Lopez Sound",
                "Mud Bay near Port Orchard",
              ],
            },
            { done: true }
          )
        : stream({ text: "It is muddy." }, { done: true })
    )
    render(chat())
    await ask("How is Mud Bay?")
    fireEvent.click(
      await screen.findByRole("button", { name: "Mud Bay near Port Orchard" })
    )
    await screen.findByText(typed("It is muddy."), {}, TYPING)
    expect(screen.queryByRole("button", { name: /Mud Bay near/ })).toBeNull()
    expect(sent[1].messages.map(({ text }) => text)).toEqual([
      "How is Mud Bay?",
      "Which Mud Bay do you mean?",
      "Mud Bay near Port Orchard",
    ])
  })

  test("an answer that breaks off is an error, not a short answer", async () => {
    answers(() => stream({ text: "The water is" }))
    render(chat())
    await ask("How is it?")
    await screen.findByRole("button", { name: "Try again" })
    const feedback = screen.getByRole("link", { name: "Give feedback" })
    expect(
      new URL(feedback.getAttribute("href")!).searchParams.get("answer")
    ).toContain("The answer broke off.")
  })

  test("says so when it is switched off", async () => {
    server.use(
      http.get("/api/ask", () => HttpResponse.json({ enabled: false }))
    )
    render(chat())
    const alert = await screen.findByRole("alert")
    expect(alert.textContent).toContain("The assistant is not switched on")
    expect(screen.queryByLabelText("Your question")).toBeNull()
  })
})
