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
const MAX_LENGTH = { user: MAX_QUESTION_LENGTH, assistant: 6000 }
const MAX_CONTEXT_LENGTH = 3000
/** The backend takes 11 messages: five exchanges and the new question */
const MESSAGES_SENT = 11

export const fetchAskEnabled = async (): Promise<boolean> => {
  const response = await fetch("/api/ask")
  if (!response.ok) return false
  return ((await response.json()) as { enabled: boolean }).enabled
}

/** Sends the conversation, whose last message is the question */
export async function sendQuestion(
  conversation: AskMessage[],
  /** What is picked on the map */
  context = "",
  signal?: AbortSignal
): Promise<AskMessage> {
  const response = await fetch("/api/ask", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify({
      messages: conversation.slice(-MESSAGES_SENT).map(({ role, text }) => ({
        role,
        text: text.slice(0, MAX_LENGTH[role]),
      })),
      context: context.slice(0, MAX_CONTEXT_LENGTH),
    }),
  })
  // A proxy's own error page is not JSON
  const body = (await response.json().catch(() => ({}))) as {
    answer?: string
    tools?: AskTool[]
    error?: string
  }
  if (!response.ok || !body.answer)
    throw new Error(body.error ?? "The assistant is not working right now.")
  return { role: "assistant", text: body.answer, tools: body.tools }
}

const TOOL_LABELS: Record<string, string> = {
  list_data: "What data there is",
  find_place: "Place names",
  drifters_released_near: "Drifters released near a place",
  drifters_released_in: "Drifters released in a water",
  drifters_arriving_in: "Drifters arriving in a water",
  drift_from_now: "Where the water goes from now",
  water_speed: "How fast the water moves",
  compare_waters: "The waters compared",
  drifters_arriving_near: "Drifters arriving at a place",
  tide_forecast: "Tide forecast",
  forecast_conditions: "Ocean forecast",
  rank_waters_now: "The waters ranked, from the forecast",
  river_plumes: "River plumes in the forecast",
  ocean_history: "Surface history, 2013-2024",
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
