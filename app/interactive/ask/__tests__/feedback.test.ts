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
const bodyOf = (url: string) => new URL(url).searchParams.get("body") ?? ""

describe("the feedback link", () => {
  test("has the question, the answer and all about it in the issue", () => {
    const url = feedbackUrl(report)
    expect(url).toMatch(/^https:\/\/github\.com\/.+\/issues\/new\?/)
    const body = bodyOf(url)
    for (const part of [
      "### Question\n\nAnd at the bottom & beyond?",
      "### Answer\n\nIt is saltier there.",
      "gemini-test",
      "2026-01-02T00:00:00.000Z",
      "2.3 s",
      "picked Budd Inlet",
      "salt@bottom; Budd Inlet; “saltier there”; **on the map now**",
      "Depth of the sea floor (water Budd Inlet)",
      "**How is Budd Inlet?**\n\nFresh.",
      navigator.userAgent,
    ])
      expect(body).toContain(part)
  })

  test("has what was typed beside what it was taken to ask", () => {
    const question = "What are the tides doing in Budd Inlet?"
    const conversation = [{ role: "user" as const, text: "tides" }]
    expect(
      bodyOf(feedbackUrl({ ...report, conversation, question }))
    ).toContain(`### Question\n\n${question}\n\n(typed: tides)`)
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
    expect(bodyOf(url)).toContain("It is saltier there.")
    expect(bodyOf(url)).toContain("gemini-test")
  })

  test("a long answer is cut to what GitHub takes", () => {
    const url = feedbackUrl({
      ...report,
      answer: "Très salé, “oui”. ".repeat(900),
    })
    expect(url.length).toBeLessThanOrEqual(7000)
    expect(bodyOf(url)).toMatch(/Très salé.*… \(cut\)\n\n### Details/)
    expect(bodyOf(url)).toContain("And at the bottom & beyond?")
  })

  test("an answer that failed says how", () => {
    const url = feedbackUrl({ ...report, answer: "", error: "Broke off." })
    expect(bodyOf(url)).toContain("### Answer\n\n**Error:** Broke off.")
  })
})
