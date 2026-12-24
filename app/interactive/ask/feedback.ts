import { GitHubLink } from "@/settings/navigation"

import { describeTool, type AskMessage, type AskTool } from "./askApi"
import { withoutLinks, type Scene } from "./scenes"

/** GitHub refuses an address of more than about 8000 characters */
const MAX_URL_LENGTH = 7000
const MAX_TITLE_LENGTH = 80
/** Of the details, when the answer is too long to go with all of them */
const LEAST_DETAILS = 900
const CUT = "… (cut)"

export interface AnswerToReport {
  /** Up to the question it answers */
  conversation: AskMessage[]
  /** With its links to the scenes */
  answer: string
  error?: string
  tools: AskTool[]
  scenes: Scene[]
  /** Of the scene on the map now */
  shown: string | null
  /** What was picked on the map */
  context: string
  /** What was typed, in full, if that was only a few words */
  question?: string
  /** Gemini's, that wrote it */
  model?: string
  /** UTC ms */
  askedAt?: number
  seconds?: number
}

const list = (lines: string[]) => lines.map((line) => `- ${line}`).join("\n")

function describeScene(scene: Scene, answer: string, shown: string | null) {
  const phrases = [...answer.matchAll(/\[([^[\]\n]+)\]\(#(\d+)\)/g)]
    .filter(([, , id]) => +id === scene.id)
    .map(([, phrase]) => `“${phrase}”`)
  return [
    `${scene.layer}${scene.level ? `@${scene.level}` : ""}`,
    scene.water,
    scene.from && `${scene.from} to ${scene.to}`,
    phrases.join(", "),
    scene.key === shown && "**on the map now**",
  ]
    .filter(Boolean)
    .join("; ")
}

function detailsOf(report: AnswerToReport) {
  const { answer, scenes, shown, tools, model, askedAt, seconds } = report
  const { innerWidth, innerHeight, devicePixelRatio, location } = window
  const isDark = document.documentElement.classList.contains("dark")
  return [
    model && `**Model:** ${model}`,
    askedAt && `**Asked:** ${new Date(askedAt).toISOString()}`,
    seconds !== undefined && `**Answered in:** ${seconds.toFixed(1)} s`,
    report.context && `**Told about the page:** ${report.context}`,
    scenes.length > 0 &&
      `**On the map:**\n${list(scenes.map((scene) => describeScene(scene, answer, shown)))}`,
    tools.length > 0 && `**Looked up:**\n${list(tools.map(describeTool))}`,
    `**Page:** ${location.origin}${location.pathname}`,
    `**Window:** ${innerWidth} x ${innerHeight} at ${devicePixelRatio}x, ${isDark ? "dark" : "light"}`,
    `**Time zone and language:** ${Intl.DateTimeFormat().resolvedOptions().timeZone}, ${navigator.language}`,
    `**Browser:** ${navigator.userAgent}`,
  ]
    .filter(Boolean)
    .join("\n\n")
}

/** A new issue on GitHub about an answer, which the reader can still change.
 * All of it is in the body: fields of a form are lost where there is none. */
export function feedbackUrl(report: AnswerToReport): string {
  const typed = report.conversation.at(-1)?.text ?? ""
  const question = report.question ?? typed
  const parts = {
    question: question === typed ? typed : `${question}\n\n(typed: ${typed})`,
    answer: [
      withoutLinks(report.answer),
      report.error && `**Error:** ${report.error}`,
    ]
      .filter(Boolean)
      .join("\n\n"),
    details: detailsOf(report),
    earlier: report.conversation
      .slice(0, -1)
      .map(({ role, text }) =>
        role === "user" ? `**${text}**` : withoutLinks(text)
      )
      .join("\n\n"),
  }
  const url = () => {
    const body = [
      "### What was wrong, or good?",
      "<!-- Please write here. This will be public: take out anything personal, also below. -->\n\n",
      `### Question\n\n${parts.question}`,
      `### Answer\n\n${parts.answer || "(none)"}`,
      `### Details\n\n${parts.details}`,
      parts.earlier && `### Earlier in the conversation\n\n${parts.earlier}`,
    ]
      .filter(Boolean)
      .join("\n\n")
    const title = `Ask the Data: ${question.replace(/\s+/g, " ").slice(0, MAX_TITLE_LENGTH)}`
    return `${GitHubLink.href}/issues/new?${new URLSearchParams({ title, body }).toString()}`
  }

  // Cut until it fits, what matters most the last
  for (const [name, least] of [
    ["earlier", 0],
    ["details", LEAST_DETAILS],
    ["answer", 0],
  ] as const)
    while (url().length > MAX_URL_LENGTH) {
      const text = Array.from(parts[name].replace(CUT, ""))
      const kept = Math.floor(text.length * 0.9)
      if (!kept || kept < least) break
      parts[name] = text.slice(0, kept).join("") + CUT
    }
  return url()
}
