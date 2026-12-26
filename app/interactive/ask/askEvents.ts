import { track } from "@/lib/analytics/posthog"

import { describeTool, type AnswerSoFar } from "./askApi"
import { withoutLinks } from "./scenes"

export interface AskedQuestion {
  question: string
  /** Typed by the reader, or one of those offered to them */
  source: "typed" | "suggestion" | "choice"
  /** The water picked on the map */
  water: string | null
  /** 1 for the first of a conversation */
  number: number
}

/**
 * Passes an answer on as it comes, and records the question and how it ended.
 * Not in the component: React's compiler leaves out one with a `finally`.
 */
export async function* recorded(
  answers: AsyncIterable<AnswerSoFar>,
  asked: AskedQuestion,
  signal: AbortSignal
): AsyncGenerator<AnswerSoFar> {
  track("ask_question", { ...asked })
  const askedAt = Date.now()
  let last: AnswerSoFar | undefined
  // Also when nobody reads on, which ends a generator without an error
  let event = "ask_stopped"
  let error: string | undefined
  try {
    for await (const soFar of answers) {
      last = soFar
      yield soFar
    }
    event = "ask_answer"
  } catch (thrown) {
    if (!signal.aborted) {
      event = "ask_failed"
      error = thrown instanceof Error ? thrown.message : String(thrown)
    }
    throw thrown
  } finally {
    track(event, {
      ...asked,
      seconds: (Date.now() - askedAt) / 1000,
      question_in_full: last?.question,
      answer: last && withoutLinks(last.text),
      model: last?.model,
      looked_up: last?.tools.map(describeTool),
      scenes: last?.scenes.map(({ layer }) => layer),
      choices: last?.choices,
      error,
    })
  }
}
