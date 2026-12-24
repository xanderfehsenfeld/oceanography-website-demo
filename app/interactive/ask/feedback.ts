import { GitHubLink } from "@/settings/navigation"

import { describeTool, type AskMessage, type AskTool } from "./askApi"
import { withoutLinks, type Scene } from "./scenes"

/** .github/ISSUE_TEMPLATE: its fields are filled in by their ids */
const TEMPLATE = "ask-feedback.yml"
/** GitHub refuses an address of more than about 8000 characters */
const MAX_URL_LENGTH = 7000
const MAX_TITLE_LENGTH = 80
const CUT = "… (cut)"

export interface AnswerToReport {
  /** Up to the question it answers */
  conversation: AskMessage[]
  answer: string
  error?: string
  tools: AskTool[]
  scenes: Scene[]
  /** Of the scene on the map now */
  shown: string | null
  /** What was picked on the map */
  context: string
}

const describeScene = (scene: Scene, shown: string | null) =>
  [
    `- ${scene.layer}${scene.level ? `@${scene.level}` : ""}`,
    scene.water,
    scene.from && `${scene.from} to ${scene.to}`,
    scene.key === shown && "on the map now",
  ]
    .filter(Boolean)
    .join("; ")

function detailsOf({
  conversation,
  tools,
  scenes,
  shown,
  context,
}: AnswerToReport) {
  const before = conversation
    .slice(0, -1)
    .filter(({ role }) => role === "user")
    .map(({ text }) => `- ${text}`)
  const list = (title: string, lines: string[]) =>
    lines.length ? [`${title}:`, ...lines].join("\n") : null
  return [
    context,
    list(
      "Shown",
      scenes.map((scene) => describeScene(scene, shown))
    ),
    list(
      "Looked up",
      tools.map((tool) => `- ${describeTool(tool)}`)
    ),
    list("Asked before", before),
    `${new Date().toISOString()}, ${window.innerWidth} x ${window.innerHeight}, ${navigator.userAgent}`,
  ]
    .filter(Boolean)
    .join("\n\n")
}

/** A new issue on GitHub about an answer, which the reader can still change */
export function feedbackUrl(report: AnswerToReport): string {
  const question = report.conversation.at(-1)?.text ?? ""
  const answer = [withoutLinks(report.answer), report.error]
    .filter(Boolean)
    .join("\n\n")
  const urlWith = (fields: Record<string, string>) =>
    `${GitHubLink.href}/issues/new?${new URLSearchParams({
      template: TEMPLATE,
      title: `Ask the Data: ${question.replace(/\s+/g, " ").slice(0, MAX_TITLE_LENGTH)}`,
      ...fields,
    }).toString()}`

  // The longest are cut until it fits, the answer last
  const fields = { question, details: detailsOf(report), answer }
  for (const name of ["details", "answer", "question"] as const)
    while (fields[name] && urlWith(fields).length > MAX_URL_LENGTH) {
      const text = Array.from(fields[name].replace(CUT, ""))
      // The question and a few hundred characters of the details are kept
      if (name === "details" && text.length < 600) break
      fields[name] = text.slice(0, Math.floor(text.length * 0.9)).join("") + CUT
    }
  return urlWith(fields)
}
