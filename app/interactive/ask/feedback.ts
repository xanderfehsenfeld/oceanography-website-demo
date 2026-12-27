import { GitHubLink } from "@/settings/navigation"

import type { UnitSystem } from "@/lib/units"

import { describeTool, type AskMessage, type AskTool } from "./askApi"
import { withoutLinks, type Scene } from "./scenes"

/** .github/ISSUE_TEMPLATE, once it is on main */
const TEMPLATE = "ask-feedback.yml"
/** GitHub refuses an address of more than about 8000 characters */
const MAX_URL_LENGTH = 7000
const MAX_TITLE_LENGTH = 80
/** Kept of what was shown and looked up, however long the answer */
const LEAST_OF_A_LIST = 300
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
  /** That the page shows it in; the answer here is as it was written */
  units?: UnitSystem
  /** What was typed, in full, if that was only a few words */
  question?: string
  /** The one of Claude or Gemini that wrote it */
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
    `${scene.layer}${(scene.level ?? scene.variable) ? `@${scene.level ?? scene.variable}` : ""}`,
    scene.water,
    scene.from && `${scene.from} to ${scene.to}`,
    phrases.join(", "),
    scene.key === shown && "**on the map now**",
  ]
    .filter(Boolean)
    .join("; ")
}

function detailsOf({
  model,
  askedAt,
  seconds,
  context,
  units,
}: AnswerToReport) {
  const { innerWidth, innerHeight, devicePixelRatio, location } = window
  const isDark = document.documentElement.classList.contains("dark")
  return list(
    [
      model && `Model: ${model}`,
      askedAt && `Asked: ${new Date(askedAt).toISOString()}`,
      seconds !== undefined && `Answered in: ${seconds.toFixed(1)} s`,
      context && `Told about the page: ${context}`,
      units === "imperial" && "Units on the page: imperial",
      `Page: ${location.origin}${location.pathname}`,
      `Window: ${innerWidth} x ${innerHeight} at ${devicePixelRatio}x, ${isDark ? "dark" : "light"}`,
      `Time zone and language: ${Intl.DateTimeFormat().resolvedOptions().timeZone}, ${navigator.language}`,
      `Browser: ${navigator.userAgent}`,
    ].filter((line) => typeof line === "string" && line !== "") as string[]
  )
}

/** A new issue on GitHub about an answer, which the reader can still change */
export function feedbackUrl(report: AnswerToReport): string {
  const { answer, error, scenes, shown, tools } = report
  const typed = report.conversation.at(-1)?.text ?? ""
  const question = report.question ?? typed
  // By the ids of the form's fields
  const fields = {
    question: question === typed ? typed : `${question}\n\n(typed: ${typed})`,
    answer: [withoutLinks(answer).trim(), error && `**Error:** ${error}`]
      .filter(Boolean)
      .join("\n\n"),
    shown: list(scenes.map((scene) => describeScene(scene, answer, shown))),
    tools: list(tools.map(describeTool)),
    details: detailsOf(report),
    earlier: report.conversation
      .slice(0, -1)
      .map(({ role, text }) =>
        role === "user" ? `**${text}**` : withoutLinks(text).trim()
      )
      .join("\n\n"),
  }
  const url = () =>
    `${GitHubLink.href}/issues/new?${new URLSearchParams({
      template: TEMPLATE,
      title: `Ask the Data: ${question.replace(/\s+/g, " ").slice(0, MAX_TITLE_LENGTH)}`,
      ...Object.fromEntries(Object.entries(fields).filter(([, text]) => text)),
    }).toString()}`

  // Cut until it fits, what matters most the last
  for (const name of ["earlier", "tools", "shown", "answer"] as const) {
    const least = name === "tools" || name === "shown" ? LEAST_OF_A_LIST : 0
    while (url().length > MAX_URL_LENGTH) {
      const text = Array.from(fields[name].replace(CUT, ""))
      const kept = Math.floor(text.length * 0.9)
      if (!kept || kept < least) break
      fields[name] = text.slice(0, kept).join("") + CUT
    }
  }
  return url()
}
