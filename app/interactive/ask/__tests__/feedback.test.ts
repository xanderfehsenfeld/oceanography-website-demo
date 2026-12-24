import { readFileSync } from "node:fs"

import { describe, expect, test } from "vitest"

import { feedbackUrl, type AnswerToReport } from "../feedback"
import type { Scene } from "../scenes"

const report: AnswerToReport = {
  conversation: [
    { role: "user", text: "How is Budd Inlet?" },
    { role: "assistant", text: "[Fresh](#1)." },
    { role: "user", text: "And at the bottom & beyond?" },
  ],
  answer: "It is [saltier there](#1).",
  tools: [{ name: "sea_floor", arguments: { water: "Budd Inlet" } }],
  scenes: [
    { key: "1-1", id: 1, layer: "salt", level: "bottom", water: "Budd Inlet" },
  ] as Scene[],
  shown: "1-1",
  context: "The reader picked Budd Inlet on the map.",
  model: "gemini-test",
  askedAt: Date.UTC(2026, 0, 2),
  seconds: 2.34,
}
const fieldsOf = (url: string) =>
  Object.fromEntries(new URL(url).searchParams) as Record<string, string>

describe("the feedback link", () => {
  test("fills in the form with the answer and all about it", () => {
    const url = feedbackUrl(report)
    expect(url).toMatch(/^https:\/\/github\.com\/.+\/issues\/new\?/)
    const { template, title, details, ...fields } = fieldsOf(url)
    expect(title).toBe("Ask the Data: And at the bottom & beyond?")
    expect(fields).toEqual({
      question: "And at the bottom & beyond?",
      answer: "It is saltier there.",
      shown: "- salt@bottom; Budd Inlet; “saltier there”; **on the map now**",
      tools: "- Depth of the sea floor (water Budd Inlet)",
      earlier: "**How is Budd Inlet?**\n\nFresh.",
    })
    for (const part of [
      "gemini-test",
      "2026-01-02T00:00:00.000Z",
      "2.3 s",
      "picked Budd Inlet",
      navigator.userAgent,
    ])
      expect(details).toContain(part)

    // GitHub drops what the form has no field for
    const form = readFileSync(`.github/ISSUE_TEMPLATE/${template}`, "utf8")
    for (const id of ["details", ...Object.keys(fields)])
      expect(form).toContain(`id: ${id}\n`)
  })

  test("has what was typed beside what it was taken to ask", () => {
    const question = "What are the tides doing in Budd Inlet?"
    const conversation = [{ role: "user" as const, text: "tides" }]
    const url = feedbackUrl({ ...report, conversation, question })
    expect(fieldsOf(url).question).toBe(`${question}\n\n(typed: tides)`)
  })

  test("a long conversation is cut before the answer is", () => {
    const url = feedbackUrl({
      ...report,
      conversation: [
        { role: "user", text: "Très salé? ".repeat(900) },
        ...report.conversation,
      ],
    })
    expect(url.length).toBeLessThanOrEqual(7000)
    expect(fieldsOf(url).answer).toBe("It is saltier there.")
  })

  test("a long answer is cut to what GitHub takes", () => {
    const url = feedbackUrl({
      ...report,
      answer: "Très salé, “oui”. ".repeat(900),
    })
    expect(url.length).toBeLessThanOrEqual(7000)
    const { answer, question, details } = fieldsOf(url)
    expect(answer).toMatch(/^Très salé.*… \(cut\)$/)
    expect(question).toBe("And at the bottom & beyond?")
    expect(details).toContain("gemini-test")
  })

  test("an answer that failed says how", () => {
    const url = feedbackUrl({ ...report, answer: "", error: "Broke off." })
    expect(fieldsOf(url).answer).toBe("**Error:** Broke off.")
  })
})
