import { readFileSync } from "node:fs"

import { describe, expect, test } from "vitest"

import { feedbackUrl, type AnswerToReport } from "../feedback"
import type { Scene } from "../scenes"

const report: AnswerToReport = {
  conversation: [
    { role: "user", text: "How is Budd Inlet?" },
    { role: "assistant", text: "Fresh." },
    { role: "user", text: "And at the bottom & beyond?" },
  ],
  answer: "It is [saltier there](#1).",
  tools: [{ name: "sea_floor", arguments: { water: "Budd Inlet" } }],
  scenes: [
    { key: "1-1", id: 1, layer: "salt", level: "bottom", water: "Budd Inlet" },
  ] as Scene[],
  shown: "1-1",
  context: "The reader picked Budd Inlet on the map.",
}
const fieldsOf = (url: string) => new URL(url).searchParams

describe("the feedback link", () => {
  test("fills in the form with the question, the answer and what it showed", () => {
    const url = feedbackUrl(report)
    expect(url).toMatch(/^https:\/\/github\.com\/.+\/issues\/new\?/)
    const fields = fieldsOf(url)
    expect(fields.get("question")).toBe("And at the bottom & beyond?")
    expect(fields.get("answer")).toBe("It is saltier there.")
    const details = fields.get("details")
    expect(details).toContain("salt@bottom; Budd Inlet; on the map now")
    expect(details).toContain("- How is Budd Inlet?")
    expect(details).toContain("picked Budd Inlet")

    const template = fields.get("template")
    const form = readFileSync(`.github/ISSUE_TEMPLATE/${template}`, "utf8")
    for (const field of ["question", "answer", "details"])
      expect(form).toContain(`id: ${field}\n`)
  })

  test("a long answer is cut to what GitHub takes", () => {
    const url = feedbackUrl({
      ...report,
      answer: "Très salé, “oui”. ".repeat(900),
    })
    expect(url.length).toBeLessThan(7001)
    const fields = fieldsOf(url)
    expect(fields.get("answer")).toMatch(/^Très salé.*… \(cut\)$/)
    expect(fields.get("question")).toBe("And at the bottom & beyond?")
  })

  test("an answer that failed says how", () => {
    const url = feedbackUrl({ ...report, answer: "", error: "Broke off." })
    expect(fieldsOf(url).get("answer")).toBe("Broke off.")
  })
})
