import { cleanup, fireEvent, render, screen } from "@testing-library/react"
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

interface Sent {
  messages: { role: string; text: string }[]
  context: string
}
let sent: Sent[] = []
const server = setupServer()

beforeAll(() => {
  server.listen()
})
beforeEach(() => {
  sent = []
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
    <AskProvider context={context}>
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
    await screen.findByText(typed("Answer 1"))
    screen.getByText("Place names (name Hood Canal)")

    rerender(chat("Dabob Bay", "About Dabob Bay"))
    const input = screen.getByLabelText("Your question")
    fireEvent.change(input, { target: { value: "is there" } })
    fireEvent.keyDown(input, { key: "Tab" })
    fireEvent.click(screen.getByRole("button", { name: "Ask" }))
    await screen.findByText(typed("Answer 2"))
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
    await screen.findByText(typed("Answer 2"))
    expect(sent[1].messages).toEqual([{ role: "user", text: "Second?" }])
  })

  test("says so when it is switched off", async () => {
    server.use(
      http.get("/api/ask", () => HttpResponse.json({ enabled: false }))
    )
    render(chat())
    await screen.findByText("The assistant is not switched on.")
  })
})
