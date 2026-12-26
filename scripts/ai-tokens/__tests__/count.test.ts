import { describe, expect, it } from "vitest"

import {
  badge,
  comment,
  count,
  MARKER,
  merge,
  pullOf,
  repliesIn,
  short,
  type Reply,
} from "../count"

const line = (id: string, written: number) =>
  JSON.stringify({
    type: "assistant",
    gitBranch: "feat/x",
    timestamp: "2026-12-20T10:00:00Z",
    message: {
      id,
      usage: {
        input_tokens: 1,
        cache_creation_input_tokens: 20,
        cache_read_input_tokens: 300,
        output_tokens: written,
      },
    },
  })

const reply = (
  branch: string,
  at = "2026-12-20T10:00:00Z",
  written = 5
): Reply => ({
  id: `${branch}${at}`,
  branch,
  at,
  tokens: { written, read: 0, cached: 0 },
})

describe("AI tokens", () => {
  it("counts a reply once, however many lines it has", () => {
    const log = [line("a", 5), line("a", 5), line("b", 7), '{"usage": '].join(
      "\n"
    )
    const pulls = [{ number: 3, branch: "feat/x", closedAt: null }]
    const day = { "2026-12-20": { written: 12, read: 42, cached: 600 } }
    expect(count(repliesIn(log), pulls)).toEqual({
      all: day,
      pulls: { 3: day },
    })
  })

  it("finds the pull request by the branch", () => {
    const pulls = [
      { number: 9, branch: "feat/x", closedAt: null },
      { number: 4, branch: "feat/x", closedAt: "2026-12-10T00:00:00Z" },
      { number: 5, branch: "main", closedAt: null },
      { number: 6, branch: "feat/tides", closedAt: "2026-12-19T00:00:00Z" },
    ]
    expect(pullOf(reply("feat/x"), pulls)?.number).toBe(9)
    expect(pullOf(reply("feat/x", "2026-12-09"), pulls)?.number).toBe(4)
    expect(pullOf(reply("worktree-tides"), pulls)?.number).toBe(6)
    expect(pullOf(reply("main"), pulls)).toBeUndefined()
    expect(pullOf(reply("feat/y"), pulls)).toBeUndefined()
  })

  it("keeps the days whose logs are gone", () => {
    const pulls = [{ number: 3, branch: "feat/x", closedAt: null }]
    const [old, today] = ["2026-12-01T00:00:00Z", "2026-12-20T00:00:00Z"]
    const kept = count(
      [reply("feat/x", old, 9), reply("feat/x", today, 2)],
      pulls
    )
    const merged = merge(kept, count([reply("feat/x", today, 5)], pulls))
    expect(
      Object.values(merged.pulls[3]).map(({ written }) => written)
    ).toEqual([9, 5])
    expect(badge(merged).message).toBe("14 since 2026-12-01")
    expect(comment(merged.pulls[3]).startsWith(MARKER)).toBe(true)
  })

  it("shortens", () => {
    expect([999, 1499, 999_960, 6_105_704].map(short)).toEqual([
      "999",
      "1k",
      "1.0M",
      "6.1M",
    ])
  })
})
