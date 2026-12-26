// Counts the AI tokens of each pull request from Claude Code's own logs.
// Free of files and of GitHub, so that it can be tested.

/** Tokens written by the model, newly read, and read again from its cache */
export interface Tokens {
  written: number
  read: number
  cached: number
}
export type Days = Record<string, Tokens>

/** What is kept, by day (UTC): the logs themselves are deleted after a month */
export interface Ledger {
  all: Days
  pulls: Record<string, Days>
}

export interface Reply {
  id: string
  /** Its subagents have the same */
  session: string
  branch: string
  at: string
  tokens: Tokens
}
export interface Pull {
  number: number
  branch: string
  closedAt: string | null
}

const NONE: Tokens = { written: 0, read: 0, cached: 0 }

/** The model's replies in one log. A reply has a line for each of its parts,
 * all with the same id and the same counts */
export function repliesIn(log: string): Reply[] {
  return log.split("\n").flatMap((line) => {
    if (!line.includes('"usage"')) return []
    let entry
    try {
      entry = JSON.parse(line)
    } catch {
      // The last line of a log that is being written
      return []
    }
    const usage = entry.message?.usage
    if (entry.type !== "assistant" || !usage) return []
    return [
      {
        id: entry.message.id,
        session: entry.sessionId ?? "",
        branch: entry.gitBranch ?? "",
        at: entry.timestamp,
        tokens: {
          written: usage.output_tokens ?? 0,
          read:
            (usage.input_tokens ?? 0) +
            (usage.cache_creation_input_tokens ?? 0),
          cached: usage.cache_read_input_tokens ?? 0,
        },
      },
    ]
  })
}

const isOpenAt = ({ closedAt }: Pull, at: string) => !closedAt || closedAt >= at

/** The pull request that a reply was for, by the branch it was written on.
 * Work on main is nobody's. Where a branch had several, it is the first that
 * was not closed yet */
export function pullOf(reply: Reply, pulls: Pull[]): Pull | undefined {
  if (!reply.branch || reply.branch === "main") return undefined
  // Claude Code calls the branch of its worktree "x" "worktree-x"
  const worktree = reply.branch.match(/^worktree-(.+)$/)?.[1]
  const own = pulls
    .filter(
      ({ branch }) =>
        branch === reply.branch ||
        (worktree && branch.split("/").at(-1) === worktree)
    )
    .sort((a, b) => a.number - b.number)
  return own.find((pull) => isOpenAt(pull, reply.at)) ?? own.at(-1)
}

/** The same for all replies. Work often starts on main, or on a branch that is
 * merged already, before it gets a branch of its own: it is for the next pull
 * request that its session works on, if there is one */
function pullsOf(replies: Reply[], pulls: Pull[]): [Reply, Pull | undefined][] {
  const next = new Map<string, Pull>()
  return replies
    .toSorted((a, b) => b.at.localeCompare(a.at))
    .map((reply) => {
      const own = pullOf(reply, pulls)
      if (own && isOpenAt(own, reply.at)) {
        next.set(reply.session, own)
        return [reply, own]
      }
      const isEarly = own || reply.branch === "main"
      return [reply, (isEarly && next.get(reply.session)) || own]
    })
}

function plus(a: Tokens, b: Tokens): Tokens {
  return {
    written: a.written + b.written,
    read: a.read + b.read,
    cached: a.cached + b.cached,
  }
}

export function sum(days: Days): Tokens {
  return Object.values(days).reduce(plus, NONE)
}

export function count(replies: Reply[], pulls: Pull[]): Ledger {
  const ledger: Ledger = { all: {}, pulls: {} }
  const once = [...new Map(replies.map((r) => [r.id, r])).values()]
  for (const [reply, pull] of pullsOf(once, pulls)) {
    const day = reply.at.slice(0, 10)
    for (const days of [
      ledger.all,
      ...(pull ? [(ledger.pulls[pull.number] ??= {})] : []),
    ])
      days[day] = plus(days[day] ?? NONE, reply.tokens)
  }
  return ledger
}

/** Each day at its fullest: of an old one some logs may be gone by now */
function fullest(a: Days = {}, b: Days = {}): Days {
  const days = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()
  return Object.fromEntries(
    days.map((day) => {
      const [x, y] = [a[day] ?? NONE, b[day] ?? NONE]
      return [day, x.written >= y.written ? x : y]
    })
  )
}

/** Where all logs of a day are still there, what is counted now is right, also
 * where it is less: the work may have been found to be for another one */
export function merge(kept: Ledger, now: Ledger): Ledger {
  const isWhole = (day: string) =>
    (now.all[day]?.written ?? 0) >= (kept.all[day]?.written ?? 0)
  const lost = (days: Days = {}): Days =>
    Object.fromEntries(Object.entries(days).filter(([day]) => !isWhole(day)))
  const numbers = Object.keys({ ...kept.pulls, ...now.pulls })
  return {
    all: fullest(kept.all, now.all),
    pulls: Object.fromEntries(
      numbers.map((n) => [n, fullest(lost(kept.pulls[n]), now.pulls[n])])
    ),
  }
}

export function short(n: number): string {
  if (n >= 999_950) return `${(n / 1e6).toFixed(1)}M`
  return n >= 1000 ? `${Math.round(n / 1000)}k` : String(n)
}

/** Finds the comment again, to change it instead of adding another */
export const MARKER = "<!-- ai-tokens -->"

export function comment(days: Days): string {
  const { written, read, cached } = sum(days)
  return `${MARKER}
**AI tokens used: ${short(written)} written**, ${short(read)} read, ${short(cached)} re-read from cache

<sub>From Claude Code's logs on the author's computer, for the work done on this pull request's branch, and before it in the same session on \`main\` or a merged branch. Work done on another computer is not in it. It measures use, not effort.</sub>`
}

/** For https://shields.io/badges/endpoint-badge */
export function badge(ledger: Ledger) {
  return {
    schemaVersion: 1,
    label: "AI tokens written",
    message: `${short(sum(ledger.all).written)} since ${Object.keys(ledger.all).sort()[0]}`,
    color: "blue",
  }
}
