import { cleanup, render, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest"

import TypedText, { sharedWords, toWords } from "../TypedText"

const BAY = "Beginning in Port Madison Bay, the drifters stay there."

describe("words", () => {
  test("joined up they are the text, with the longest phrase in bold", () => {
    const words = toWords(BAY, ["Port Madison", "Port Madison Bay"])
    expect(words.map((word) => word.text).join("")).toBe(BAY)
    expect(
      words
        .filter((word) => word.isStrong)
        .map((word) => word.text)
        .join("")
    ).toBe("Port Madison Bay")
  })

  test("shared from the beginning", () => {
    const count = (a: string, b: string) =>
      sharedWords(toWords(a, []), toWords(b, []))
    expect(count("a b c", "a b d")).toBe(2)
    expect(count("a b c", "a b c")).toBe(3)
    expect(count("", "a b")).toBe(0)
  })
})

describe("TypedText", () => {
  const stubMotion = (reduced: boolean) =>
    vi.stubGlobal("matchMedia", () => ({
      matches: reduced,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  beforeEach(() => stubMotion(false))
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })
  const paragraph = () => document.querySelector("p")!

  test("types to the end, with the whole text there from the start", async () => {
    render(<TypedText text={BAY} />)
    expect(paragraph().textContent).toBe(BAY)
    expect(paragraph().dataset.typing).toBeDefined()
    await waitFor(() => expect(paragraph().dataset.typing).toBeUndefined(), {
      timeout: 4000,
    })
    expect(paragraph().querySelector(".opacity-0")).toBeNull()
  })

  test("no typing with reduced motion", () => {
    stubMotion(true)
    render(<TypedText text={BAY} />)
    expect(paragraph().dataset.typing).toBeUndefined()
  })
})
