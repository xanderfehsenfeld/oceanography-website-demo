"use client"

import type { ReactNode } from "react"
import { ScatterplotLayer, TextLayer } from "@deck.gl/layers"
import useSWRImmutable from "swr/immutable"

import {
  CHECK_WORDS,
  checkCells,
  errorPhrase,
  evidence,
  MIN_CELL_CASTS,
  MODEL_CHECK_URL,
  VERDICT_LABEL,
  worstArea,
  type CheckCell,
  type CheckQuestion,
  type CheckResult,
  type ModelCheck,
  type Verdict,
} from "@/lib/ocean/model-check"
import { wordedMeasure } from "@/lib/units"
import { useUnitSystem } from "@/components/settings/unit-system"

/** What a map's field is checked as; no question where nothing measured it */
export interface CheckSpec {
  question: CheckQuestion | null
  /** The small print of the check, or all there is to say without a question */
  note?: ReactNode
  /** The field is from a newer version of the model than the one checked */
  olderModel?: boolean
}

const fetchCheck = async (url: string): Promise<ModelCheck> => {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`${response.status} for ${url}`)
  return response.json()
}

/** The measurements' file (about 80 kB sent), once it is needed */
export function useModelCheck(needed: boolean) {
  return useSWRImmutable(needed ? MODEL_CHECK_URL : null, fetchCheck).data
}

/** Colours that people with any colour vision can tell apart (Okabe-Ito) */
const COLORS: Record<Verdict, [number, number, number]> = {
  good: [0, 158, 115],
  fair: [240, 228, 66],
  poor: [213, 94, 0],
  few: [160, 160, 160],
}
const css = (v: Verdict) => `rgb(${COLORS[v].join(" ")})`

function Dot({ verdict }: { verdict: Verdict }) {
  return (
    <span
      aria-hidden
      className="inline-block size-2.5 rounded-full border border-white outline outline-1 outline-black/60"
      style={{ background: css(verdict) }}
    />
  )
}

/**
 * Under a map's legend: whether the model can be trusted for the water on
 * screen, in a line or two, and what says so.
 */
export function ModelCheckNote({
  check,
  spec,
  cells,
  shown = false,
  onShow,
}: {
  check: ModelCheck | undefined
  spec: CheckSpec
  /** The measured places it is for; null until that is known */
  cells: CheckCell[] | null
  /** Whether the dots are on the map */
  shown?: boolean
  /** Left out where there is no map to put the dots on */
  onShow?: (shown: boolean) => void
}) {
  const system = useUnitSystem()
  const { question, note, olderModel } = spec
  const frame = (children: ReactNode) => (
    <div
      role="note"
      aria-label="Model check"
      data-testid="model-check"
      // As wide as the card it is in, never what makes it wide
      className="mt-1.5 w-0 min-w-full border-t border-current/20 pt-1 text-[11px] leading-snug"
    >
      {children}
    </div>
  )
  if (!question) return note ? frame(note) : null
  if (!check || !cells) return null

  const result = checkCells(check, cells, question)
  const { name, limits, units } = CHECK_WORDS[question.field]
  const limit = (value: number) => wordedMeasure(value, units, system, true)
  const worst = result && worstArea(check, cells, question, result)

  return frame(
    <>
      <p>
        <Dot verdict={result?.verdict ?? "few"} />{" "}
        <strong>
          {result ? VERDICT_LABEL[result.verdict] : "Not measured here"}
          {result && result.verdict !== "few" ? ": " : "."}
        </strong>
        {result &&
          result.verdict !== "few" &&
          `${name} ${errorPhrase(question.field, result, system)}${
            worst
              ? `. Worst in ${worst.area}: ${errorPhrase(question.field, worst.result, system)}`
              : ""
          }.`}
      </p>
      <p>
        {result && (
          <span className="opacity-75">
            According to {evidence(check, result)}
            {olderModel && ", with an older model version"}.{" "}
          </span>
        )}
        {onShow && (
          <button
            type="button"
            className="cursor-pointer font-medium underline underline-offset-2"
            onClick={() => onShow(!shown)}
          >
            {shown ? "Hide places" : "Show where"}
          </button>
        )}
      </p>
      {shown && (
        <p>
          Typical error: <Dot verdict="good" /> to {limit(limits[0])}{" "}
          <Dot verdict="fair" /> to {limit(limits[1])} <Dot verdict="poor" />{" "}
          over {limit(limits[1])}. + too high, − too low.
        </p>
      )}
      {/* The small print, where there is room or it was asked for */}
      {note && (shown || !onShow) && <p className="opacity-75">{note}</p>}
    </>
  )
}

export interface CheckDot {
  cell: CheckCell
  result: CheckResult
}

/** The dots for a question: every place with enough casts to judge */
export const checkDots = (
  check: ModelCheck,
  question: CheckQuestion
): CheckDot[] =>
  check.cells.flatMap((cell) => {
    const result = checkCells(check, [cell], question, MIN_CELL_CASTS)
    return result && result.verdict !== "few" ? [{ cell, result }] : []
  })

const DOTS_ID = "model-check-dots"
const ON_TOP = { depthCompare: "always", depthWriteEnabled: false } as const
const at = (d: CheckDot): [number, number] => [d.cell.lng, d.cell.lat]

export function checkLayers(dots: CheckDot[]) {
  return [
    new ScatterplotLayer<CheckDot>({
      id: DOTS_ID,
      data: dots,
      getPosition: at,
      // More casts, a bigger dot: 5 casts to a few hundred
      getRadius: (d) => Math.min(11, 5 + Math.log2(d.result.casts / 5)),
      radiusUnits: "pixels",
      getFillColor: (d) => COLORS[d.result.verdict],
      stroked: true,
      getLineColor: [25, 25, 25],
      getLineWidth: 1.25,
      lineWidthUnits: "pixels",
      pickable: true,
      parameters: ON_TOP,
    }),
    new TextLayer<CheckDot>({
      id: `${DOTS_ID}-signs`,
      data: dots.filter((d) => d.result.leans),
      getPosition: at,
      getText: (d) => (d.result.leans === "high" ? "+" : "−"),
      characterSet: ["+", "−"],
      getSize: 14,
      getColor: [0, 0, 0],
      fontWeight: 700,
      parameters: ON_TOP,
    }),
  ]
}

/** The dot under the pointer, from the map's own hover */
export const dotAt = (info: {
  layer?: { id: string } | null
  object?: unknown
}): CheckDot | null =>
  info.layer?.id === DOTS_ID ? ((info.object as CheckDot) ?? null) : null

/** What a dot says when pointed at */
export function CheckDotText({
  check,
  dot: { cell, result },
  question,
}: {
  check: ModelCheck
  dot: CheckDot
  question: CheckQuestion
}) {
  const system = useUnitSystem()
  const { name } = CHECK_WORDS[question.field]
  return (
    <div className="space-y-0.5">
      <strong className="first-letter:uppercase">{cell.area}</strong>
      <p>
        Model {name} {errorPhrase(question.field, result, system)}
      </p>
      <p className="opacity-75">{evidence(check, result)}</p>
    </div>
  )
}
