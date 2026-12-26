"use client"

import { useEffect, useEffectEvent, useState } from "react"
import { animate } from "motion"

import { cn } from "@/lib/utils"
import { useReducedMotion } from "@/app/interactive/ocean/_shared/useReducedMotion"

const WORDS_PER_SECOND = 14

interface Word {
  /** With the space after it, if any */
  text: string
  isStrong: boolean
}

/** The words of `text`, those in one of the `strong` phrases marked. */
export function toWords(text: string, strong: string[]): Word[] {
  // Longest first: "Port Madison Bay" before "Port Madison"
  const phrases = [...strong]
    .sort((a, b) => b.length - a.length)
    .map((phrase) => phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
  // Split on a group: every other part is a phrase
  const parts = phrases.length
    ? text.split(new RegExp(`(${phrases.join("|")})`))
    : [text]
  return parts.flatMap((part, i) =>
    part
      .split(/(?<=\s)/)
      .filter(Boolean)
      .map((word) => ({ text: word, isStrong: i % 2 === 1 }))
  )
}

/** How many words two texts have in common from the beginning */
export function sharedWords(a: Word[], b: Word[]): number {
  const differs = b.findIndex((word, i) => word.text !== a[i]?.text)
  return differs < 0 ? b.length : differs
}

/**
 * A text that is typed out word by word. When it changes, the words it still
 * begins with stay and the typing goes on from there, so a text that changes
 * often can be read. All of it is laid out from the start: nothing moves as
 * the words appear, and screen readers get the whole text.
 */
export default function TypedText({
  text,
  strong = [],
}: {
  text: string
  /** Phrases to set in bold */
  strong?: string[]
}) {
  const reducedMotion = useReducedMotion()
  const words = toWords(text, strong)
  const [typed, setTyped] = useState({ text, words, count: 0 })
  if (typed.text !== text)
    setTyped({
      text,
      words,
      count: Math.min(typed.count, sharedWords(typed.words, words)),
    })

  const total = words.length
  const typedSoFar = useEffectEvent(() => typed.count)
  useEffect(() => {
    const from = typedSoFar()
    if (reducedMotion || from >= total) return
    const typing = animate(from, total, {
      duration: (total - from) / WORDS_PER_SECOND,
      ease: "linear",
      onUpdate: (value) => {
        const count = Math.floor(value)
        setTyped((now) => (now.count === count ? now : { ...now, count }))
      },
    })
    return () => typing.stop()
  }, [text, total, reducedMotion])

  const count = reducedMotion ? total : typed.count
  return (
    <p data-typing={count < total || undefined}>
      {words.map((word, i) => {
        const Tag = word.isStrong ? "strong" : "span"
        return (
          <Tag
            key={i}
            className={cn(
              i < count
                ? "transition-opacity duration-400 motion-reduce:transition-none"
                : "opacity-0"
            )}
          >
            {word.text}
            {i === count - 1 && count < total && (
              // Out of the flow, not to push the words after it
              <span
                aria-hidden
                className="absolute ml-px h-[1.1em] w-[0.45em] rounded-[1px] bg-current opacity-60"
              />
            )}
          </Tag>
        )
      })}
    </p>
  )
}
