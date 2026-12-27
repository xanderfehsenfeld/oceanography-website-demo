"use client"

import { useEffect, useEffectEvent, useRef, type ReactNode } from "react"
import {
  ActionBarPrimitive,
  AssistantRuntimeProvider,
  AuiIf,
  ComposerPrimitive,
  ErrorPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  useAui,
  useAuiState,
  useLocalRuntime,
  type ChatModelAdapter,
  type ThreadMessage,
} from "@assistant-ui/react"
import { LuArrowUp, LuSquare } from "react-icons/lu"
import useSWR from "swr"

import { isAnalyticsOn, track } from "@/lib/analytics/posthog"
import { asksForUnits, textInUnits } from "@/lib/units-in-text"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useUnitSystem } from "@/components/settings/unit-system"

import AnswerText from "./AnswerText"
import {
  describeTool,
  fetchAskEnabled,
  streamAnswer,
  type AskMessage,
  type AskSource,
  type AskTool,
} from "./askApi"
import { recorded } from "./askEvents"
import type { Buoy } from "./buoys"
import { feedbackUrl, type AnswerToReport } from "./feedback"
import { inText } from "./places"
import QuestionInput from "./QuestionInput"
import { useShownScene } from "./SceneContext"
import { wantsSection, withoutLinks, type Scene } from "./scenes"

const EXAMPLES = [
  "What is interesting in the water right now?",
  "Which river plumes are out there now?",
  "Where is the water most acidic?",
  "Where is the deepest point, and how deep is it?",
  "Which waters have the longest drifter tracks?",
  "What is the fastest water in Admiralty Inlet, and when?",
  "Which rivers feed Budd Inlet?",
  "Which year had the warmest surface water in Puget Sound?",
  "How do rivers get into the model?",
  "What goes into the oxygen on the map?",
]
/** Suggestions: first about the water picked, the rest general */
const examplesFor = (water: string | null) => {
  if (!water) return EXAMPLES
  const name = inText(water)
  return [
    `What is ${name} like right now?`,
    `Where does the water in ${name} go today?`,
    `Is there a river plume in ${name}?`,
    `How does the model handle ${name}?`,
    ...EXAMPLES,
  ]
}

/** Of the suggestions, the first ones that are about the water picked */
const ABOUT_WATER = 3
/** Left free above the newest question */
const ABOVE_QUESTION_PX = 12
/** As many as fit in one row; the others still complete what is typed */
const SHOWN = 4

const textOf = ({ content }: ThreadMessage) =>
  content.map((part) => (part.type === "text" ? part.text : "")).join("")

/** Whether an answer is on its way with nothing of it to be seen yet */
export const useIsWorkingItOut = () =>
  useAuiState(({ thread: { isRunning, messages } }) => {
    const last = messages.at(-1)
    return (
      isRunning &&
      !(
        last?.role === "assistant" &&
        (textOf(last) ||
          (last.metadata.custom.scenes as Scene[] | undefined)?.length)
      )
    )
  })

/** What an answer to a question about drifters opens with */
const showsDrifters = ({ layer, into }: Scene) =>
  !into && (layer === "drifters" || layer === "arriving" || layer === "drifter")

/** What a few words such as "tides" were taken to ask: told with the answer */
const questionInFull = (answer: ThreadMessage | undefined) =>
  answer?.role === "assistant"
    ? (answer.metadata.custom.question as string | undefined)
    : undefined

/** The conversation, without questions that got no answer */
export const toConversation = (
  messages: readonly ThreadMessage[]
): AskMessage[] =>
  messages.flatMap((message, i) => {
    const text = textOf(message)
    const next = messages[i + 1]
    const isUnanswered = message.role === "user" && next && !textOf(next)
    return text && message.role !== "system" && !isUnanswered
      ? [{ role: message.role, text: questionInFull(next) ?? text }]
      : []
  })

/** The conversation's state, for the dock and the card on the map */
export function AskProvider({
  water = null,
  contextFor,
  onQuestion,
  onScene,
  children,
}: {
  /** The one picked on the map */
  water?: string | null
  /** What is picked on the page: the assistant is told */
  contextFor: (question: string) => string
  onQuestion?: (text: string) => void
  /** The first thing an answer has to show on the map */
  onScene?: (scene: Scene | null) => void
  children: ReactNode
}) {
  const adapter: ChatModelAdapter = {
    async *run({ messages, abortSignal }) {
      const conversation = toConversation(messages)
      const typed = conversation.at(-1)?.text ?? ""
      let question = typed
      const context = contextFor(question)
      const offered = messages.at(-2)?.metadata.custom.choices
      const asked = {
        question,
        source: (offered as string[] | undefined)?.includes(question)
          ? ("choice" as const)
          : examplesFor(water).includes(question)
            ? ("suggestion" as const)
            : ("typed" as const),
        water,
        number: messages.filter(({ role }) => role === "user").length,
      }
      onQuestion?.(question)
      const askedAt = Date.now()
      let lead: string | null = null
      let hasScenes = false
      let any: Scene | undefined
      for await (const soFar of recorded(
        streamAnswer(conversation, context, abortSignal),
        asked,
        abortSignal
      )) {
        const { text, tools, sources, scenes, buoys, choices, model } = soFar
        question = soFar.question ?? typed
        hasScenes = scenes.length > 0
        const section = scenes.find(({ layer }) => layer === "section")
        // Not only the drifters that end up in one place
        any = scenes.find(({ into }) => !into)
        // The camera turns to a cross-section: not off to something else first
        const first = wantsSection(question)
          ? section
          : (/\bdrift/i.test(question) && scenes.find(showsDrifters)) || any
        if (first && first.key !== lead) {
          lead = first.key
          onScene?.(first)
        }
        yield {
          content: [{ type: "text", text }],
          metadata: {
            custom: {
              tools,
              sources,
              scenes,
              buoys,
              choices,
              context,
              question: soFar.question,
              model,
              askedAt,
              seconds: (Date.now() - askedAt) / 1000,
            },
          },
        }
      }
      // One was asked for, but there is none of that water
      if (!lead && any) onScene?.(any)
      // What a draft showed that did not count after all
      if (lead && !hasScenes) onScene?.(null)
    },
  }
  return (
    <AssistantRuntimeProvider runtime={useLocalRuntime(adapter)}>
      {children}
    </AssistantRuntimeProvider>
  )
}

const Disclaimer = () => (
  <p className="text-[11px] leading-tight text-muted-foreground">
    Anthropic’s Claude or Google’s Gemini writes the answers from LiveOcean
    model results and can be wrong. Anthropic, Google or both may read and keep
    what you type. Not for navigation, spill response or rescue.
    {isAnalyticsOn() && (
      <>
        {" "}
        If you allowed it, this site{" "}
        <a href="/privacy" className="underline underline-offset-2">
          records what you ask
        </a>
        .
      </>
    )}
  </p>
)

/** Whether the assistant is switched on; undefined until it is known */
export const useAskEnabled = () => useSWR("ask-enabled", fetchAskEnabled)

const LOADING = "Getting the chat ready…"
const block = "motion-reduce:animate-none"

/** The dock before it can be asked in, in the same sizes */
export function AskDockSkeleton({ children }: { children?: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <p role="status" className="sr-only">
        {LOADING}
      </p>
      <div aria-busy className="contents">
        <div aria-hidden className="flex gap-1.5 overflow-hidden">
          {EXAMPLES.slice(0, SHOWN).map((prompt) => (
            <Skeleton
              key={prompt}
              className={`h-7 shrink-0 rounded-full px-3 text-xs whitespace-nowrap ${block}`}
            >
              {prompt}
            </Skeleton>
          ))}
        </div>
        <div className="flex flex-wrap items-stretch gap-2">
          {children}
          <div
            aria-hidden
            className="min-h-11 min-w-40 flex-1 rounded-md border border-input bg-background px-3 py-1.5 text-sm text-muted-foreground max-md:py-2 max-md:text-base md:min-h-17"
          >
            {LOADING}
          </div>
          <Skeleton className={`w-14 rounded-md max-md:w-11 ${block}`} />
        </div>
      </div>
      <Disclaimer />
    </div>
  )
}

/** Where to ask, docked under the map: about anything, picked or not */
export function AskDock({
  water,
  isSmall = false,
  children,
}: {
  water: string | null
  /** On a phone: as low as it can be */
  isSmall?: boolean
  /** Beside the question */
  children?: ReactNode
}) {
  const { data: enabled, error } = useAskEnabled()
  const suggestions = examplesFor(water)
  const hasConversation = useHasConversation()
  // Under an answer only those about the water picked
  const shown = suggestions.slice(
    0,
    !hasConversation ? SHOWN : water ? ABOUT_WATER : 0
  )
  if (enabled === undefined && !error)
    return <AskDockSkeleton>{children}</AskDockSkeleton>
  if (!enabled)
    return (
      <div className="flex flex-wrap items-center gap-3 text-sm">
        {children}
        <p role="alert" className="py-2 text-base text-destructive">
          The assistant is not switched on, so it cannot answer questions.
          {process.env.NODE_ENV === "development" &&
            " Set CLAUDE_API_KEY or GEMINI_API_KEY in backend/.env and restart the backend."}
        </p>
      </div>
    )
  return (
    <div className="flex flex-col gap-2">
      {shown.length > 0 && (
        <div className="flex [scrollbar-width:none] gap-1.5 overflow-x-auto">
          {shown.map((prompt) => (
            <ThreadPrimitive.Suggestion
              key={prompt}
              prompt={prompt}
              send
              asChild
            >
              <button
                type="button"
                className="h-7 shrink-0 cursor-pointer rounded-full border px-3 text-xs whitespace-nowrap hover:bg-map-panel-hover focus-visible:ring-2 focus-visible:ring-map-panel-ring focus-visible:outline-none focus-visible:ring-inset disabled:opacity-50"
              >
                {prompt}
              </button>
            </ThreadPrimitive.Suggestion>
          ))}
        </div>
      )}
      <ComposerPrimitive.Root className="flex flex-wrap items-stretch gap-2">
        {children}
        <QuestionInput
          suggestions={suggestions}
          placeholder={
            !isSmall
              ? "Ask anything about these waters"
              : water
                ? `Ask about ${inText(water)}`
                : "Ask about these waters"
          }
        />
        <AuiIf condition={({ thread }) => !thread.isRunning}>
          <ComposerPrimitive.Send asChild>
            <Button
              aria-label="Ask"
              title="Ask"
              className="h-auto w-14 max-md:w-11"
            >
              <LuArrowUp aria-hidden className="size-6" />
            </Button>
          </ComposerPrimitive.Send>
        </AuiIf>
        <AuiIf condition={({ thread }) => thread.isRunning}>
          <ComposerPrimitive.Cancel asChild>
            <Button
              variant="outline"
              aria-label="Stop"
              title="Stop"
              className="h-auto w-14 max-md:w-11"
            >
              <LuSquare aria-hidden className="size-5 fill-current" />
            </Button>
          </ComposerPrimitive.Cancel>
        </AuiIf>
      </ComposerPrimitive.Root>
      {/* Then it is under the answers */}
      {!hasConversation && <Disclaimer />}
    </div>
  )
}

export const useHasConversation = () =>
  useAuiState(({ thread }) => thread.messages.length > 0)

/**
 * The questions and answers in full size: beside the map's subject, or under
 * the map on a phone.
 */
export function AskAnswers() {
  const aui = useAui()
  const list = useRef<HTMLDivElement>(null)
  const written = useRef<HTMLDivElement>(null)
  // The newest question at the top, so that a long answer is read from its
  // beginning: when it is asked. As it is written the text stays where it is
  const asked = useAuiState(({ thread }) => thread.messages.length)
  // Again as the answer or the window grows, which there may be too little of
  // at first (a phone's keyboard closes), until the reader moves the text
  const pin = useEffectEvent(() => {
    const element = list.current
    const questions = element?.querySelectorAll<HTMLElement>("[data-question]")
    if (element?.dataset.pinned && questions?.length)
      element.scrollTop =
        questions[questions.length - 1].offsetTop - ABOVE_QUESTION_PX
  })
  useEffect(() => {
    if (!list.current) return
    list.current.dataset.pinned = "true"
    pin()
  }, [asked])
  useEffect(() => {
    if (!list.current || !written.current) return
    const observer = new ResizeObserver(() => pin())
    observer.observe(list.current)
    observer.observe(written.current)
    return () => observer.disconnect()
  }, [])
  const unpin = () => delete list.current?.dataset.pinned
  return (
    <ThreadPrimitive.Root
      data-testid="answers"
      className="map-surface not-prose flex h-full animate-in flex-col border-l text-base duration-500 fade-in slide-in-from-right-8 motion-reduce:animate-none max-md:border-l-0 max-md:slide-in-from-right-0"
      onPointerMove={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between border-b px-5 py-2 max-md:px-4 max-md:pt-0 max-md:pb-1.5">
        <h2 className="text-lg font-semibold max-md:text-sm">Answers</h2>
        <button
          type="button"
          className="cursor-pointer text-sm underline underline-offset-2"
          onClick={() => aui.thread().reset()}
        >
          Clear
        </button>
      </div>
      <div
        ref={list}
        data-answers
        onPointerDown={unpin}
        onWheel={unpin}
        onKeyDown={unpin}
        className="relative flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-5 py-4 max-md:px-4 max-md:py-3"
      >
        <div ref={written} className="flex shrink-0 flex-col gap-3">
          <ThreadPrimitive.Messages
            components={{ UserMessage, AssistantMessage }}
          />
        </div>
        <div className="shrink-0 border-t pt-2">
          <Disclaimer />
        </div>
      </div>
    </ThreadPrimitive.Root>
  )
}

function UserMessage() {
  const id = useAuiState(({ message }) => message.id)
  const inFull = useAuiState(({ thread: { messages } }) =>
    questionInFull(messages[messages.findIndex((m) => m.id === id) + 1])
  )
  return (
    <MessagePrimitive.Root
      data-question
      className="text-lg leading-snug font-semibold whitespace-pre-wrap not-first:mt-3 not-first:border-t not-first:pt-4"
    >
      {inFull ?? <MessagePrimitive.Parts />}
    </MessagePrimitive.Root>
  )
}

/** What the last answer asks the reader to pick from, if it is a question */
export const useChoices = () =>
  useAuiState(({ thread }) =>
    thread.isRunning
      ? undefined
      : (thread.messages.at(-1)?.metadata.custom.choices as
          string[] | undefined)
  )

const NO_SCENES: Scene[] = []
const NO_BUOYS: Buoy[] = []

/** To an issue on GitHub with the question and the answer already in it */
function FeedbackLink({
  tools,
  scenes,
}: {
  tools: AskTool[]
  scenes: Scene[]
}) {
  const messages = useAuiState(({ thread }) => thread.messages)
  const message = useAuiState(({ message }) => message)
  const { shown } = useShownScene()
  const units = useUnitSystem()
  const { status } = message
  const { context, question, model, askedAt, seconds } = message.metadata
    .custom as Partial<AnswerToReport>
  const conversation = toConversation(
    messages.slice(
      0,
      messages.findIndex(({ id }) => id === message.id)
    )
  )
  const url = feedbackUrl({
    conversation,
    answer: textOf(message),
    error:
      status?.type === "incomplete" && status.error
        ? messageOf(status.error)
        : undefined,
    tools,
    scenes,
    shown,
    context: context ?? "",
    units,
    question,
    model,
    askedAt,
    seconds,
  })
  return (
    <a
      href={url}
      onClick={() =>
        track("ask_feedback", {
          question: question ?? conversation.at(-1)?.text,
          answer: withoutLinks(textOf(message)),
        })
      }
      target="_blank"
      rel="noreferrer"
      title="Opens an issue on GitHub with this question and answer filled in"
      className="float-right mt-3 text-sm text-muted-foreground underline underline-offset-2"
    >
      Give feedback
    </a>
  )
}

/** What assistant-ui keeps of an error is an object with its message */
const messageOf = (error: unknown) =>
  typeof error === "object" && error && "message" in error
    ? String(error.message)
    : String(error)

const TryAgain = () => (
  <ActionBarPrimitive.Reload asChild>
    <Button variant="outline" size="sm">
      Try again
    </Button>
  </ActionBarPrimitive.Reload>
)

function AssistantMessage() {
  const tools = useAuiState(
    ({ message }) => message.metadata.custom.tools as AskTool[] | undefined
  )
  const scenes = useAuiState(
    ({ message }) => message.metadata.custom.scenes as Scene[] | undefined
  )
  const text = useAuiState(({ message }) =>
    message.content
      .map((part) => (part.type === "text" ? part.text : ""))
      .join("")
  )
  // "How deep is that in feet?" is answered in feet, whatever the setting
  const isInUnitsAsked = useAuiState(({ thread, message }) => {
    const at = thread.messages.findIndex(({ id }) => id === message.id)
    return at > 0 && asksForUnits(textOf(thread.messages[at - 1]))
  })
  const system = useUnitSystem()
  const sources = useAuiState(
    ({ message }) => message.metadata.custom.sources as AskSource[] | undefined
  )
  const buoys = useAuiState(
    ({ message }) => message.metadata.custom.buoys as Buoy[] | undefined
  )
  const isRunning = useAuiState(
    ({ message }) => message.status?.type === "running"
  )
  const isStopped = useAuiState(
    ({ message: { status } }) =>
      status?.type === "incomplete" && status.reason === "cancelled"
  )
  const isLast = useAuiState(({ message }) => message.isLast)
  const choices = useChoices()
  // A choice that is a water is outlined on the map while it is pointed at
  const { find, point } = useShownScene()
  const latest = tools?.at(-1)
  return (
    <MessagePrimitive.Root aria-live="polite" aria-busy={isRunning}>
      {text && (
        <AnswerText
          text={isInUnitsAsked ? text : textInUnits(text, system)}
          scenes={scenes ?? NO_SCENES}
          buoys={buoys ?? NO_BUOYS}
        />
      )}
      {isRunning && !text && (
        <p className="animate-pulse text-muted-foreground motion-reduce:animate-none">
          {latest ? `Looking up: ${describeTool(latest)}…` : "Thinking…"}
        </p>
      )}
      {isLast && choices && (
        <div className="mt-3 flex flex-wrap gap-2">
          {choices.map((choice) => (
            <ThreadPrimitive.Suggestion
              key={choice}
              prompt={choice}
              send
              asChild
            >
              <Button
                variant="outline"
                className="h-auto text-left text-base whitespace-normal"
                onPointerEnter={() => point(find?.(choice)[0]?.place ?? null)}
                onPointerLeave={() => point(null)}
                onClick={() => point(null)}
              >
                {choice}
              </Button>
            </ThreadPrimitive.Suggestion>
          ))}
        </div>
      )}
      <MessagePrimitive.Error>
        <ErrorPrimitive.Root className="mt-2 flex items-center gap-3 text-destructive">
          <ErrorPrimitive.Message />
          <TryAgain />
        </ErrorPrimitive.Root>
      </MessagePrimitive.Error>
      {isStopped && !text && (
        <div className="mt-2 flex items-center gap-3 text-muted-foreground">
          Stopped.
          <TryAgain />
        </div>
      )}
      {!isRunning && (
        <FeedbackLink tools={tools ?? []} scenes={scenes ?? NO_SCENES} />
      )}
      {!isRunning && !!tools?.length && (
        <details className="mt-3 text-sm text-muted-foreground">
          <summary className="w-fit cursor-pointer">Data used</summary>
          <ul className="mt-1 list-disc pl-5">
            {tools.map((tool, i) => (
              <li key={i}>{describeTool(tool)}</li>
            ))}
          </ul>
        </details>
      )}
      {!isRunning && !!sources?.length && (
        <details className="mt-3 text-sm text-muted-foreground">
          <summary className="w-fit cursor-pointer">In the code</summary>
          <ul className="mt-1 list-disc pl-5">
            {sources.map(({ title, url }) => (
              <li key={url}>
                <a
                  href={url}
                  target="_blank"
                  rel="noreferrer"
                  className="underline underline-offset-2"
                >
                  {title}
                </a>
              </li>
            ))}
          </ul>
        </details>
      )}
    </MessagePrimitive.Root>
  )
}
