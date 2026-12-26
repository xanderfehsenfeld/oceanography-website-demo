import type { ComponentType, ReactNode } from "react"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import { SWRConfig } from "swr"
import { afterEach, beforeEach, expect, test, vi } from "vitest"

import { AskDock, AskProvider } from "../AskChat"
import AskExplorer from "../AskExplorer"

// The map's code never arrives
vi.mock("next/dynamic", () => ({
  default: (_: unknown, { loading }: { loading?: ComponentType }) =>
    loading ?? (() => null),
}))
vi.mock("@/app/interactive/ocean/_shared/ExplorerLayout", () => ({
  default: ({ map }: { map: ReactNode }) => map,
}))

let isWide = true
const asked = vi.fn<() => Promise<Response>>()
beforeEach(() => {
  asked.mockReset()
  asked.mockReturnValue(new Promise(() => undefined))
  vi.stubGlobal("fetch", asked)
  vi.stubGlobal("matchMedia", () => ({
    matches: isWide,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }))
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe = vi.fn()
      disconnect = vi.fn()
    }
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const open = (page = <AskExplorer>{null}</AskExplorer>) => {
  const cache = new Map()
  return render(<SWRConfig value={{ provider: () => cache }}>{page}</SWRConfig>)
    .container
}
const dock = (
  <AskProvider contextFor={() => ""}>
    <AskDock water={null} />
  </AskProvider>
)
const blocksOf = (container: HTMLElement) => [
  ...container.querySelectorAll("[data-slot=skeleton]"),
]

test.each([
  ["a wide window", true],
  ["a phone", false],
])("the chat is announced while the map loads, on %s", async (_, wide) => {
  isWide = wide
  open()
  // Once: on a phone the dock is there by itself
  expect(screen.getAllByRole("status")).toHaveLength(1)
  expect(screen.getByRole("status").textContent).toMatch(/getting the chat/i)
})

test("whether it can be asked is found out without waiting for the map", async () => {
  isWide = true
  open()
  await waitFor(() => expect(asked).toHaveBeenCalledWith("/api/ask"))
})

test("the skeleton gives way to the question's box", async () => {
  let answer: (response: Response) => void = () => undefined
  asked.mockReturnValue(new Promise((resolve) => (answer = resolve)))
  const container = open(dock)
  screen.getByRole("status")
  expect(container.querySelector("[aria-busy=true]")).not.toBeNull()
  expect(blocksOf(container).length).toBeGreaterThan(0)
  for (const { classList } of blocksOf(container))
    expect(classList).toContain("motion-reduce:animate-none")
  expect(screen.queryByRole("alert")).toBeNull()

  answer(Response.json({ enabled: true }))
  await screen.findByLabelText("Your question")
  expect(screen.queryByRole("status")).toBeNull()
  expect(blocksOf(container)).toHaveLength(0)
})

test.each([
  ["is switched off", () => Promise.resolve(Response.json({ enabled: false }))],
  ["cannot be reached", () => Promise.reject(new Error("offline"))],
])("nothing goes on loading when the assistant %s", async (_, reply) => {
  asked.mockImplementation(reply)
  const container = open(dock)
  await screen.findByRole("alert")
  expect(blocksOf(container)).toHaveLength(0)
})
