import { beforeEach, describe, expect, test, vi } from "vitest"

import { track } from "@/lib/analytics/posthog"

import type { AnswerSoFar } from "../askApi"
import { recorded, type AskedQuestion } from "../askEvents"

vi.mock(import("@/lib/analytics/posthog"), async (importOriginal) => ({
  ...(await importOriginal()),
  track: vi.fn(),
}))
beforeEach(() => vi.mocked(track).mockClear())

const asked: AskedQuestion = {
  question: "Tides?",
  source: "typed",
  water: null,
  number: 1,
}
const soFar = (text: string): AnswerSoFar => ({ text, tools: [], scenes: [] })
async function* answers(error?: Error) {
  yield soFar("They")
  if (error) throw error
  yield soFar("They [rise](#1).")
}
const readAll = async (all: AsyncGenerator) => {
  while (!(await all.next()).done);
}
const events = () => vi.mocked(track).mock.calls

describe("recorded", () => {
  test("a question, and its whole answer", async () => {
    const seen: string[] = []
    const { signal } = new AbortController()
    for await (const { text } of recorded(answers(), asked, signal))
      seen.push(text)
    expect(seen).toEqual(["They", "They [rise](#1)."])
    expect(events().map(([name]) => name)).toEqual([
      "ask_question",
      "ask_answer",
    ])
    expect(events()[1][1]).toMatchObject({ ...asked, answer: "They rise." })
  })

  test("a failure, which is still thrown", async () => {
    const { signal } = new AbortController()
    const all = recorded(answers(new Error("No")), asked, signal)
    await expect(readAll(all)).rejects.toThrow("No")
    expect(events()[1]).toMatchObject(["ask_failed", { error: "No" }])
  })

  test("one that was stopped, by an error or by not reading on", async () => {
    const stop = new AbortController()
    stop.abort()
    const all = recorded(answers(new Error("Aborted")), asked, stop.signal)
    await expect(readAll(all)).rejects.toThrow()
    const left = recorded(answers(), asked, stop.signal)
    await left.next()
    await left.return(undefined)
    const ends = events().filter(([name]) => name !== "ask_question")
    expect(ends).toMatchObject([
      ["ask_stopped", { error: undefined }],
      ["ask_stopped", { answer: "They" }],
    ])
  })
})
