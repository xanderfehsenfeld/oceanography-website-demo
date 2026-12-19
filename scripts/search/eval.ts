/**
 * Scores search against scripts/search/eval-set.ts (requirement 2.6):
 * `pnpm run search:eval`. Uses the same engine as the browser's worker.
 *
 *   --verbose   list every case, not only the misses
 */
import { createEngine, type SearchHit } from "@/lib/search/engine"

import { evalSet, type EvalCase, type EvalKind } from "./eval-set"
import { collectRecords } from "./sources"

const TOP_1_TARGET = 0.8
const TOP_5_TARGET = 0.95

const pageOf = (url: string) => url.split(/[?#]/)[0]

export interface EvalOutcome {
  case: EvalCase
  top1: boolean
  top5: boolean
  got: string[]
}

export function judge(test: EvalCase, hits: SearchHit[]): EvalOutcome {
  const pages = hits.slice(0, 5).map((hit) => pageOf(hit.url))
  return {
    case: test,
    top1: pages.length > 0 && test.expect.includes(pages[0]),
    top5: pages.some((page) => test.expect.includes(page)),
    got: pages,
  }
}

const percent = (part: number, whole: number) =>
  `${((100 * part) / Math.max(whole, 1)).toFixed(0)}%`.padStart(4)

const meets = (outcomes: EvalOutcome[]) =>
  outcomes.filter((it) => it.top1).length / outcomes.length >= TOP_1_TARGET &&
  outcomes.filter((it) => it.top5).length / outcomes.length >= TOP_5_TARGET

/**
 * Prints a table for one mode and returns whether it meets the targets.
 * `kinds` limits which cases count towards that (all are still printed).
 */
export function report(
  name: string,
  outcomes: EvalOutcome[],
  kinds?: EvalKind[]
): boolean {
  const verbose = process.argv.includes("--verbose")
  const row = (label: string, group: EvalOutcome[]) =>
    console.log(
      `  ${label.padEnd(22)} top-1 ${percent(group.filter((it) => it.top1).length, group.length)}   top-5 ${percent(group.filter((it) => it.top5).length, group.length)}   (${group.length})`
    )

  console.log(`\n${name}`)
  for (const kind of new Set(outcomes.map((it) => it.case.kind))) {
    row(
      kind,
      outcomes.filter((it) => it.case.kind === kind)
    )
  }
  row("all", outcomes)

  const judged = kinds
    ? outcomes.filter((it) => kinds.includes(it.case.kind))
    : outcomes
  if (kinds) row(`judged (${kinds.length} kinds)`, judged)

  for (const outcome of outcomes) {
    if (outcome.top1 && !verbose) continue
    const mark = outcome.top1 ? "ok  " : outcome.top5 ? "top5" : "MISS"
    console.log(
      `    ${mark} [${outcome.case.kind}] "${outcome.case.query}" → ${outcome.got[0] ?? "(nothing)"}`
    )
  }

  const passed = meets(judged)
  console.log(`  ${passed ? "meets" : "BELOW"} the targets`)
  return passed
}

async function main() {
  const engine = await createEngine(await collectRecords())

  const keyword: EvalOutcome[] = []
  for (const test of evalSet) {
    keyword.push(judge(test, (await engine.keyword(test.query)).hits))
  }
  // Without the embedding model nothing can match by meaning alone, so
  // keyword-only search answers for the cases that do not need it
  const passed = report("Keyword and typo-tolerant (no model)", keyword, [
    "keyword",
    "typo",
    "prefix",
    "synonym",
  ])

  console.log(
    `\nTargets: top-1 ≥ ${TOP_1_TARGET * 100}%, top-5 ≥ ${TOP_5_TARGET * 100}%`
  )
  if (!passed) process.exit(1)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
