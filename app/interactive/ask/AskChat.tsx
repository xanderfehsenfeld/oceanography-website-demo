"use client"

import { useEffect, useRef, type ReactNode } from "react"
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
import useSWR from "swr"

import { Button } from "@/components/ui/button"
import TypedText from "@/app/interactive/drifters/_pathways/TypedText"

import {
  describeTool,
  fetchAskEnabled,
  sendQuestion,
  type AskMessage,
  type AskTool,
} from "./askApi"
import QuestionInput from "./QuestionInput"

const EXAMPLES = [
  "Which river plumes are out there now?",
  "Where is the water most acidic?",
  "Which waters have the longest drifter tracks?",
  "What is the fastest water in Admiralty Inlet, and when?",
  "Which rivers feed Budd Inlet?",
  "Which year had the warmest surface water in Puget Sound?",
]
/** Suggestions: first about the water picked, the rest general */
const examplesFor = (water: string | null) =>
  water
    ? [
        `What is ${water} like right now?`,
        `Is there a river plume in ${water}?`,
        ...EXAMPLES,
      ]
    : EXAMPLES

/** As many as fit in one row; the others still complete what is typed */
const SHOWN = 4

const textOf = ({ content }: ThreadMessage) =>
  content.map((part) => (part.type === "text" ? part.text : "")).join("")

/** The conversation, without questions that got no answer */
export const toConversation = (
  messages: readonly ThreadMessage[]
): AskMessage[] =>
  messages.flatMap((message, i) => {
    const text = textOf(message)
    const next = messages[i + 1]
    const isUnanswered = message.role === "user" && next && !textOf(next)
    return text && message.role !== "system" && !isUnanswered
      ? [{ role: message.role, text }]
      : []
  })

/** The conversation's state, for the dock and the card on the map */
export function AskProvider({
  context,
  children,
}: {
  /** What is picked on the page: the assistant is told */
  context: string
  children: ReactNode
}) {
  const adapter: ChatModelAdapter = {
    async run({ messages, abortSignal }) {
      const { text, tools } = await sendQuestion(
        toConversation(messages),
        context,
        abortSignal
      )
      return {
        content: [{ type: "text", text }],
        metadata: { custom: { tools } },
      }
    },
  }
  return (
    <AssistantRuntimeProvider runtime={useLocalRuntime(adapter)}>
      {children}
    </AssistantRuntimeProvider>
  )
}

/** Where to ask, docked under the map: about anything, picked or not */
export function AskDock({
  water,
  children,
}: {
  water: string | null
  /** Beside the question */
  children?: ReactNode
}) {
  const { data: enabled, isLoading } = useSWR("ask-enabled", fetchAskEnabled)
  const suggestions = examplesFor(water)
  if (!enabled)
    return (
      <div className="flex flex-wrap items-center gap-3 text-sm">
        {children}
        {!isLoading && <p>The assistant is not switched on.</p>}
      </div>
    )
  return (
    <div className="flex flex-col gap-2">
      <div className="flex [scrollbar-width:none] gap-1.5 overflow-x-auto">
        {suggestions.slice(0, SHOWN).map((prompt) => (
          <ThreadPrimitive.Suggestion key={prompt} prompt={prompt} send asChild>
            <button
              type="button"
              className="h-7 shrink-0 cursor-pointer rounded-full border px-3 text-xs whitespace-nowrap hover:bg-map-panel-hover focus-visible:ring-2 focus-visible:ring-map-panel-ring focus-visible:outline-none focus-visible:ring-inset disabled:opacity-50"
            >
              {prompt}
            </button>
          </ThreadPrimitive.Suggestion>
        ))}
      </div>
      <ComposerPrimitive.Root className="flex flex-wrap items-stretch gap-2">
        {children}
        <QuestionInput suggestions={suggestions} />
        <AuiIf condition={({ thread }) => !thread.isRunning}>
          <ComposerPrimitive.Send asChild>
            <Button className="h-auto px-6 text-base">Ask</Button>
          </ComposerPrimitive.Send>
        </AuiIf>
        <AuiIf condition={({ thread }) => thread.isRunning}>
          <ComposerPrimitive.Cancel asChild>
            <Button variant="outline" className="h-auto px-6 text-base">
              Stop
            </Button>
          </ComposerPrimitive.Cancel>
        </AuiIf>
      </ComposerPrimitive.Root>
      <p className="text-[11px] leading-tight text-muted-foreground">
        Google&apos;s Gemini writes the answers from LiveOcean model results and
        can be wrong. Google may read and keep what you type. Not for
        navigation, spill response or rescue.
      </p>
    </div>
  )
}

export const useHasConversation = () =>
  useAuiState(({ thread }) => thread.messages.length > 0)

/** The questions and answers, in a card on the map */
export function AskAnswers() {
  const aui = useAui()
  const list = useRef<HTMLDivElement>(null)
  // The newest question at the top, so that a long answer is read from its
  // beginning: when it is asked, and again when there is an answer under it
  const newest = useAuiState(
    ({ thread }) => `${thread.messages.length} ${thread.isRunning}`
  )
  useEffect(() => {
    const questions =
      list.current?.querySelectorAll<HTMLElement>("[data-question]")
    if (questions?.length)
      list.current!.scrollTop = questions[questions.length - 1].offsetTop
  }, [newest])
  return (
    <ThreadPrimitive.Root className="text-xs leading-snug max-md:text-sm">
      <div className="mb-1 flex justify-between">
        <p className="font-semibold">Answers</p>
        <button
          type="button"
          className="cursor-pointer underline underline-offset-2"
          onClick={() => aui.thread().reset()}
        >
          Clear
        </button>
      </div>
      <div
        ref={list}
        className="relative flex flex-col gap-2 overflow-y-auto md:max-h-[min(20rem,38vh)]"
      >
        <ThreadPrimitive.Messages
          components={{ UserMessage, AssistantMessage }}
        />
      </div>
    </ThreadPrimitive.Root>
  )
}

function UserMessage() {
  return (
    <MessagePrimitive.Root
      data-question
      className="font-medium whitespace-pre-wrap not-first:border-t not-first:pt-2"
    >
      <MessagePrimitive.Parts />
    </MessagePrimitive.Root>
  )
}

/** Typed out word by word, as the drifter pages' summaries are */
const TypedAnswer = ({ text }: { text: string }) => <TypedText text={text} />

function AssistantMessage() {
  const tools = useAuiState(
    ({ message }) => message.metadata.custom.tools as AskTool[] | undefined
  )
  const isRunning = useAuiState(
    ({ message }) => message.status?.type === "running"
  )
  return (
    <MessagePrimitive.Root aria-live="polite">
      {isRunning ? (
        <p className="animate-pulse text-muted-foreground motion-reduce:animate-none">
          Looking at the data…
        </p>
      ) : (
        <div className="whitespace-pre-wrap">
          <MessagePrimitive.Parts components={{ Text: TypedAnswer }} />
        </div>
      )}
      <MessagePrimitive.Error>
        <ErrorPrimitive.Root className="flex items-center gap-3 text-destructive">
          <ErrorPrimitive.Message />
          <ActionBarPrimitive.Reload asChild>
            <Button variant="outline" size="sm">
              Try again
            </Button>
          </ActionBarPrimitive.Reload>
        </ErrorPrimitive.Root>
      </MessagePrimitive.Error>
      {!!tools?.length && (
        <details className="mt-1 text-muted-foreground">
          <summary className="cursor-pointer">Data used</summary>
          <ul className="mt-1 list-disc pl-5">
            {tools.map((tool, i) => (
              <li key={i}>{describeTool(tool)}</li>
            ))}
          </ul>
        </details>
      )}
    </MessagePrimitive.Root>
  )
}
