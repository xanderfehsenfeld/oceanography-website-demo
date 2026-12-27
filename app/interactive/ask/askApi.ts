import type { Buoy } from "./buoys"
import { withoutLinks, type Scene } from "./scenes"

export interface AskMessage {
  role: "user" | "assistant"
  text: string
  /** What the assistant looked up for this answer */
  tools?: AskTool[]
}

export interface AskTool {
  name: string
  arguments: Record<string, unknown>
}

export const MAX_QUESTION_LENGTH = 1000
const MAX_LENGTH = { user: MAX_QUESTION_LENGTH, assistant: 12_000 }
const MAX_CONTEXT_LENGTH = 3000
/** The backend takes 11 messages: five exchanges and the new question */
const MESSAGES_SENT = 11

/** An answer is read from the backend itself: Netlify, which passes the other
 * requests on, cuts it off after 30 seconds. Set in next.config.mjs */
const ANSWERS_URL = process.env.NEXT_PUBLIC_ANSWERS_URL ?? "/api/ask"

export const fetchAskEnabled = async (): Promise<boolean> => {
  const response = await fetch("/api/ask")
  if (!response.ok) return false
  return ((await response.json()) as { enabled: boolean }).enabled
}

/** A line of the model's code, or of this site's, that an answer rests on */
export interface AskSource {
  title: string
  url: string
}

/** An answer as far as it has come */
export interface AnswerSoFar {
  /** Its links, [a phrase](#1), are to the scenes by their id */
  text: string
  /** What was looked up for it, the newest last */
  tools: AskTool[]
  /** Where the code says how something is worked out */
  sources?: AskSource[]
  scenes: Scene[]
  /** Those it may speak of, with what they measure just now */
  buoys?: Buoy[]
  /** When it is a question back: what the reader can answer */
  choices?: string[]
  /** What it answers, in full, when only a few words were typed */
  question?: string
  /** Which model of Claude or Gemini writes it */
  model?: string
}

interface AskEvent {
  question?: string
  model?: string
  text?: string
  tool?: AskTool
  sources?: AskSource[]
  buoys?: Buoy[]
  scene?: Omit<Scene, "key">
  choices?: string[]
  /** What came so far does not count */
  reset?: boolean
  error?: string
  done?: boolean
}

const STREAM = "application/x-ndjson"
const NOT_WORKING = "The assistant is not working right now."

/** The lines of a response as they arrive */
async function* linesOf(body: ReadableStream<Uint8Array>) {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let rest = ""
  for (;;) {
    const { done, value } = await reader.read()
    rest += done ? decoder.decode() : decoder.decode(value, { stream: true })
    const lines = rest.split("\n")
    rest = done ? "" : (lines.pop() ?? "")
    yield* lines.filter((line) => line.trim())
    if (done) return
  }
}

let answersBegun = 0

/** Sends the conversation, whose last message is the question */
export async function* streamAnswer(
  conversation: AskMessage[],
  /** What is picked on the map */
  context = "",
  signal?: AbortSignal
): AsyncGenerator<AnswerSoFar> {
  const response = await fetch(ANSWERS_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: STREAM },
    signal,
    body: JSON.stringify({
      messages: conversation.slice(-MESSAGES_SENT).map(({ role, text }) => ({
        role,
        text: withoutLinks(text).slice(0, MAX_LENGTH[role]),
      })),
      context: context.slice(0, MAX_CONTEXT_LENGTH),
    }),
  })
  if (!response.ok || !response.body) {
    // A proxy's own error page is not JSON
    const body = (await response.json().catch(() => ({}))) as AskEvent
    throw new Error(body.error ?? NOT_WORKING)
  }
  if (!response.headers.get("Content-Type")?.includes(STREAM)) {
    // A backend that answers in one piece
    const body = (await response.json().catch(() => ({}))) as {
      answer?: string
      tools?: AskTool[]
    }
    if (!body.answer) throw new Error(NOT_WORKING)
    yield { text: body.answer, tools: body.tools ?? [], scenes: [] }
    return
  }

  let answer = ++answersBegun
  let soFar: AnswerSoFar = { text: "", tools: [], scenes: [] }
  let isWhole = false
  for await (const line of linesOf(response.body)) {
    const event = JSON.parse(line) as AskEvent
    if (event.error) throw new Error(event.error)
    if (event.done) isWhole = true
    if (event.reset) {
      soFar = { ...soFar, text: "", scenes: [], choices: undefined }
      // Its scenes are others, though they are numbered from 1 again
      answer = ++answersBegun
    }
    if (event.question) soFar = { ...soFar, question: event.question }
    if (event.model) soFar = { ...soFar, model: event.model }
    if (event.tool) soFar = { ...soFar, tools: [...soFar.tools, event.tool] }
    if (event.sources) {
      // Two lookups can rest on the same line
      const known = new Set(soFar.sources?.map(({ url }) => url))
      const added = event.sources.filter(({ url }) => !known.has(url))
      soFar = { ...soFar, sources: [...(soFar.sources ?? []), ...added] }
    }
    if (event.buoys) {
      const known = new Set(soFar.buoys?.map(({ name }) => name))
      const added = event.buoys.filter(({ name }) => !known.has(name))
      soFar = { ...soFar, buoys: [...(soFar.buoys ?? []), ...added] }
    }
    if (event.scene) {
      const scene = { ...event.scene, key: `${answer}-${event.scene.id}` }
      soFar = { ...soFar, scenes: [...soFar.scenes, scene] }
    }
    if (event.choices) soFar = { ...soFar, choices: event.choices }
    if (event.text)
      soFar = {
        ...soFar,
        // A mark that is left out leaves the space before it
        text: (soFar.text + event.text).replace(/ +([.,;:])(?=\s)/g, "$1"),
      }
    yield soFar
  }
  if (!isWhole) throw new Error("The answer broke off.")
}

const TOOL_LABELS: Record<string, string> = {
  water_report: "All about a water",
  notable_now: "What stands out now",
  real_samples: "Real samples, 2013-2023",
  samples_against_model: "Real samples beside the model",
  cross_section: "The water from the side",
  live_buoys: "Buoys, measured just now",
  list_data: "What data there is",
  find_place: "Place names",
  drifters_released_near: "Drifters released near a place",
  drifters_released_in: "Drifters released in a water",
  drifters_arriving_in: "Drifters arriving in a water",
  drift_from_now: "Where the water goes from now",
  water_speed: "How fast the water moves",
  compare_waters: "The waters compared",
  find_drifters: "Single drifters",
  how_usual: "The same season in 2013–2024",
  drifters_arriving_near: "Drifters arriving at a place",
  tide_forecast: "Tide forecast",
  forecast_conditions: "Ocean forecast",
  rank_waters_now: "The waters ranked, from the forecast",
  river_plumes: "River plumes in the forecast",
  ocean_history: "Surface history, 2013-2024",
  sea_floor: "Depth of the sea floor",
  how_it_is_worked_out: "How the model works it out",
  low_oxygen_area: "Low-oxygen area, 2014-2024",
  monthly_history: "Monthly record, 2014-2024",
  normal_temperature: "Usual surface temperature",
  bloom_start: "Spring bloom, 2013-2024",
  depth_profile: "Water column, 2014-2024",
  model_accuracy: "The model against measurements",
}

/** "Drifters released near a place (lat 47.61, lon -122.42)" */
export function describeTool({ name, arguments: args }: AskTool): string {
  const details = Object.entries(args)
    .map(([key, value]) => `${key.replaceAll("_", " ")} ${String(value)}`)
    .join(", ")
  return `${TOOL_LABELS[name] ?? name}${details && ` (${details})`}`
}
