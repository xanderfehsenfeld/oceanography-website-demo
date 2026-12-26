"use client"

import { useEffect, useEffectEvent, useRef, useState } from "react"

import { track } from "@/lib/analytics/posthog"
import { cn } from "@/lib/utils"
import { useReducedMotion } from "@/app/interactive/ocean/_shared/useReducedMotion"

import type { Place } from "./places"
import { useShownScene } from "./SceneContext"
import { parseAnswer, upTo, type Block, type Scene } from "./scenes"

/** The pointer must rest on a phrase this long: it may only be passing */
const REST_MS = 250
/** Letters a second at least, and the share of what is waiting besides */
const LETTERS_PER_SECOND = 45
const CATCH_UP_PER_SECOND = 0.8

/**
 * How much of a text to show: it is written out steadily, however unevenly
 * its pieces arrive, and faster the more of it is waiting.
 */
function useWriting(text: string) {
  const reducedMotion = useReducedMotion()
  const [length, setLength] = useState(0)
  const isBehind = length < text.length
  const step = useEffectEvent((seconds: number) => {
    const waiting = text.length - length
    setLength(
      Math.min(
        text.length,
        length + seconds * (LETTERS_PER_SECOND + waiting * CATCH_UP_PER_SECOND)
      )
    )
  })
  useEffect(() => {
    if (reducedMotion || !isBehind) return
    // From the first frame on: its time can be before that of this effect
    let before: number | null = null
    let raf = requestAnimationFrame(function tick(now) {
      step(Math.min(100, now - (before ?? now)) / 1000)
      before = now
      raf = requestAnimationFrame(tick)
    })
    return () => cancelAnimationFrame(raf)
  }, [isBehind, reducedMotion])
  return reducedMotion ? text.length : Math.min(length, text.length)
}

/** An answer: its phrases can be pointed at, to see on the map what they say */
export default function AnswerText({
  text,
  scenes,
}: {
  text: string
  scenes: Scene[]
}) {
  const length = useWriting(text)
  const blocks = parseAnswer(upTo(text, Math.floor(length)))
  return (
    <div
      className="space-y-3 leading-relaxed"
      data-typing={length < text.length || undefined}
    >
      {inLists(blocks).map((group, i) =>
        group[0].kind === "item" ? (
          <ul key={i} className="list-disc space-y-1 pl-5">
            {group.map((block, k) => (
              <li key={k}>
                <Spans block={block} scenes={scenes} />
              </li>
            ))}
          </ul>
        ) : (
          <p key={i}>
            <Spans block={group[0]} scenes={scenes} />
          </p>
        )
      )}
    </div>
  )
}

/** Items that follow each other are one list */
function inLists(blocks: Block[]): Block[][] {
  const groups: Block[][] = []
  for (const block of blocks) {
    const last = groups.at(-1)
    if (block.kind === "item" && last?.[0].kind === "item") last.push(block)
    else groups.push([block])
  }
  return groups
}

function Spans({ block, scenes }: { block: Block; scenes: Scene[] }) {
  const { find } = useShownScene()
  // Each place once in a paragraph: more would be hard to read
  const named = new Set<string>()
  const withPlaces = (text: string) =>
    find
      ? find(text).map((piece, i) => {
          if (!piece.place || named.has(piece.text)) return piece.text
          named.add(piece.text)
          return <PlaceName key={i} name={piece.text} place={piece.place} />
        })
      : text
  return block.spans.map((span, i) => {
    if (span.kind === "strong")
      return <strong key={i}>{withPlaces(span.text)}</strong>
    const scene =
      span.kind === "scene" && scenes.find(({ id }) => id === span.id)
    return scene ? (
      <Phrase key={i} scene={scene} text={span.text} />
    ) : (
      <span key={i}>{withPlaces(span.text)}</span>
    )
  })
}

/** A water or a river: pointed at, it is outlined on the map. A click goes
 * there, and picks a water for the next question */
function PlaceName({ name, place }: { name: string; place: Place }) {
  const { shown, point, visit } = useShownScene()
  // It can go while it is pointed at
  const letGo = useEffectEvent(() => point(null))
  const open = () => {
    track("ask_place_opened", { place: name })
    visit(name, place)
  }
  useEffect(() => () => letGo(), [])
  return (
    <span
      role="button"
      tabIndex={0}
      title={
        place.waters.length === 1
          ? "Pick it, to ask about it"
          : "Go there on the map"
      }
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return
        event.preventDefault()
        open()
      }}
      onClick={open}
      onFocus={() => point(place)}
      onBlur={() => point(null)}
      onPointerEnter={() => point(place)}
      onPointerLeave={() => point(null)}
      className={cn(
        "cursor-pointer rounded-sm underline decoration-amber-500 decoration-1 underline-offset-4 transition-colors hover:bg-amber-500/25 focus-visible:ring-2 focus-visible:ring-map-panel-ring focus-visible:outline-none",
        shown === `place-${name}` && "bg-amber-500/25"
      )}
    >
      {name}
    </span>
  )
}

function Phrase({ scene, text }: { scene: Scene; text: string }) {
  const { shown, show, peek, point } = useShownScene()
  const timer = useRef<number | undefined>(undefined)
  const isPeeking = useRef(false)
  const letGo = () => {
    window.clearTimeout(timer.current)
    if (!isPeeking.current) return
    isPeeking.current = false
    peek(null)
  }
  // It can go while it is pointed at
  const letGoAtLast = useEffectEvent(letGo)
  useEffect(() => () => letGoAtLast(), [])
  const isShown = shown === scene.key
  const opened = (by: "click" | "hover") =>
    track("ask_scene_opened", { phrase: text, layer: scene.layer, by })
  const open = () => {
    window.clearTimeout(timer.current)
    opened("click")
    show(scene)
  }
  return (
    // Not a <button>: that is a box, and would not break over lines
    <span
      role="button"
      tabIndex={0}
      aria-pressed={isShown}
      title="Show on the map"
      onKeyDown={(event) => {
        if (event.key !== "Enter" && event.key !== " ") return
        event.preventDefault()
        open()
      }}
      onClick={open}
      onPointerEnter={({ pointerType }) => {
        if (pointerType !== "mouse") return
        // A drifter leaves the water it is named by
        if (scene.layer !== "drifter")
          point({ waters: scene.waters, rivers: [] })
        if (!isShown)
          timer.current = window.setTimeout(() => {
            isPeeking.current = true
            opened("hover")
            peek(scene)
          }, REST_MS)
      }}
      onPointerLeave={() => {
        letGo()
        point(null)
      }}
      className={cn(
        "cursor-pointer rounded-sm box-decoration-clone underline decoration-map-panel-ring decoration-dotted decoration-2 underline-offset-4 transition-colors hover:bg-map-panel-ring/20 focus-visible:ring-2 focus-visible:ring-map-panel-ring focus-visible:outline-none",
        isShown && "bg-map-panel-ring/25 decoration-solid"
      )}
    >
      {text}
    </span>
  )
}
