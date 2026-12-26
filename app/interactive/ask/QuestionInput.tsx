"use client"

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react"
import { ComposerPrimitive, useAui, useAuiState } from "@assistant-ui/react"

import { SHOWN_IN_REPLAYS } from "@/lib/analytics/posthog"

import { MAX_QUESTION_LENGTH } from "./askApi"

/** The first suggestion that goes on from what is typed */
const completionOf = (suggestions: string[], typed: string) =>
  typed
    ? suggestions.find(
        (text) =>
          text.length > typed.length &&
          text.toLowerCase().startsWith(typed.toLowerCase())
      )
    : undefined

/**
 * The question's box. A suggestion that goes on from what is typed is in it
 * as pale text; Tab or the right arrow completes it, and so does a tap on
 * "Tab".
 */
export default function QuestionInput({
  suggestions,
  placeholder,
}: {
  suggestions: string[]
  placeholder: string
}) {
  const aui = useAui()
  const typed = useAuiState(({ composer }) => composer.text)
  const messages = useAuiState(({ thread }) => thread.messages.length)
  const input = useRef<HTMLTextAreaElement>(null)
  const hintId = useId()

  // Ready to be typed in when the page has loaded, and for the next question:
  // the button that sent the last one is gone, and the focus with it.
  // Not on a touch screen, where the keyboard would cover the map, and not
  // when the reader is already somewhere else
  useEffect(() => {
    if (
      document.activeElement === document.body &&
      window.matchMedia("(pointer: fine)").matches
    )
      input.current?.focus({ preventScroll: true })
  }, [messages])

  // What was typed when the reader sent the suggestion away
  const [dismissed, setDismissed] = useState<string | null>(null)
  const suggestion =
    dismissed === typed ? undefined : completionOf(suggestions, typed)
  const rest = suggestion?.slice(typed.length) ?? ""

  const accept = () => {
    if (!suggestion) return
    aui.composer().setText(suggestion)
    input.current?.focus()
  }
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      !suggestion ||
      event.nativeEvent.isComposing ||
      event.shiftKey ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey
    )
      return
    const { selectionStart, selectionEnd, value } = event.currentTarget
    const isAtEnd =
      selectionStart === value.length && selectionEnd === value.length
    if (event.key === "Tab" || (event.key === "ArrowRight" && isAtEnd)) {
      event.preventDefault()
      accept()
    }
    // Then Tab leaves the box, as anywhere else
    if (event.key === "Escape") setDismissed(typed)
  }

  return (
    <div className="relative min-w-40 flex-1">
      <ComposerPrimitive.Input
        ref={input}
        aria-label="Your question"
        data-replay={SHOWN_IN_REPLAYS}
        aria-describedby={rest ? hintId : undefined}
        placeholder={placeholder}
        autoFocus={false}
        minRows={1}
        maxRows={4}
        maxLength={MAX_QUESTION_LENGTH}
        onKeyDown={onKeyDown}
        className="block min-h-11 w-full resize-none rounded-md border border-input bg-background px-3 py-1.5 text-sm break-words outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 max-md:py-2 max-md:text-base md:min-h-17"
      />
      {/* The same text in the same place, to put the rest after it */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 overflow-hidden border border-transparent px-3 py-1.5 text-sm break-words whitespace-pre-wrap max-md:py-2 max-md:text-base"
      >
        <span className="invisible">{typed}</span>
        {rest && (
          <span className="text-muted-foreground">
            {rest}
            <button
              type="button"
              tabIndex={-1}
              onClick={accept}
              className="pointer-events-auto ml-2 cursor-pointer rounded border px-1.5 align-middle text-[11px] leading-4"
            >
              Tab
            </button>
          </span>
        )}
      </div>
      {rest && (
        <span id={hintId} className="sr-only">
          Suggestion: {suggestion} Press Tab to use it, Escape to dismiss it.
        </span>
      )}
    </div>
  )
}
