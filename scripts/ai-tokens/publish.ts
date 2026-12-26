// pnpm run tokens            shows the counts
// pnpm run tokens --publish  comments on the pull requests, and updates the badge
import { execFileSync } from "node:child_process"
import { globSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { basename, dirname, join } from "node:path"

import {
  badge,
  comment,
  count,
  MARKER,
  merge,
  pullOf,
  repliesIn,
  short,
  sum,
  type Ledger,
  type Pull,
} from "./count"

// A branch of its own, so that no pull request has the counts among its changes
const BRANCH = "ai-tokens"

function run(command: string, args: string[], input?: string): string {
  return execFileSync(command, args, {
    encoding: "utf8",
    input,
    maxBuffer: 1e9,
    stdio: ["pipe", "pipe", "pipe"],
  })
}

function api(path: string, method = "GET", body?: object) {
  const args = ["api", `repos/{owner}/{repo}/${path}`, "--method", method]
  return JSON.parse(
    body
      ? run("gh", [...args, "--input", "-"], JSON.stringify(body))
      : run("gh", args)
  )
}

function pullRequests(): Pull[] {
  const fields = "number,headRefName,closedAt"
  return JSON.parse(
    run("gh", [
      ..."pr list --state all --limit 10000 --json".split(" "),
      fields,
    ])
  ).map((pull: { number: number; headRefName: string; closedAt: string }) => ({
    number: pull.number,
    branch: pull.headRefName,
    closedAt: pull.closedAt,
  }))
}

/** The replies in the logs of this repository and its worktrees, of which some
 * were beside it: those only count for a branch that has a pull request here */
function replies(pulls: Pull[]) {
  const [, main] = run("git", ["worktree", "list", "--porcelain"]).match(
    /^worktree (.+)$/m
  )!
  // Claude Code names the folder of a project's logs by its path
  const slug = (path: string) => path.replace(/[^a-zA-Z0-9]/g, "-")
  const projects = join(homedir(), ".claude", "projects")
  return globSync(`${slug(dirname(main))}-*/**/*.jsonl`, {
    cwd: projects,
  }).flatMap((file) => {
    const found = repliesIn(readFileSync(join(projects, file), "utf8"))
    const folder = file.split("/")[0]
    return folder === slug(main) || folder.startsWith(`${slug(main)}-`)
      ? found
      : found.filter((reply) => pullOf(reply, pulls))
  })
}

function keptLedger(): { ledger: Ledger; head?: string } {
  const [ref] = api(`git/matching-refs/heads/${BRANCH}`).filter(
    ({ ref }: { ref: string }) => basename(ref) === BRANCH
  )
  if (!ref) return { ledger: { all: {}, pulls: {} } }
  const { content } = api(`contents/ledger.json?ref=${BRANCH}`)
  return {
    ledger: JSON.parse(Buffer.from(content, "base64").toString()),
    head: ref.object.sha,
  }
}

function save(ledger: Ledger, head?: string) {
  const file = (path: string, content: object) => ({
    path,
    mode: "100644",
    type: "blob",
    content: `${JSON.stringify(content, null, 1)}\n`,
  })
  const tree = api("git/trees", "POST", {
    tree: [file("ledger.json", ledger), file("badge.json", badge(ledger))],
  })
  const commit = api("git/commits", "POST", {
    message: "Count the AI tokens [skip ci] [skip netlify]",
    tree: tree.sha,
    parents: head ? [head] : [],
  })
  if (head) api(`git/refs/heads/${BRANCH}`, "PATCH", { sha: commit.sha })
  else api("git/refs", "POST", { ref: `refs/heads/${BRANCH}`, sha: commit.sha })
}

/** Whether something had to be written */
function say(number: string, body: string): boolean {
  const mine = JSON.parse(
    run("gh", [
      "api",
      "--paginate",
      "--slurp",
      `repos/{owner}/{repo}/issues/${number}/comments?per_page=100`,
    ])
  )
    .flat()
    .find((c: { body: string }) => c.body.startsWith(MARKER))
  if (mine?.body === body) return false
  if (mine) api(`issues/comments/${mine.id}`, "PATCH", { body })
  else api(`issues/${number}/comments`, "POST", { body })
  return true
}

async function main() {
  const pulls = pullRequests()
  const { ledger: kept, head } = keptLedger()
  const ledger = merge(kept, count(replies(pulls), pulls))

  for (const [number, days] of Object.entries(ledger.pulls)) {
    const { written, read, cached } = sum(days)
    console.log(
      `#${number}`.padEnd(6),
      `${short(written)} written, ${short(read)} read, ${short(cached)} from cache`
    )
  }
  const inPulls = Object.values(ledger.pulls).map((days) => sum(days).written)
  console.log(
    `${badge(ledger).message}, ${short(inPulls.reduce((a, b) => a + b, 0))} of it for ${inPulls.length} pull requests`
  )

  if (process.argv.includes("--publish")) {
    if (JSON.stringify(ledger) !== JSON.stringify(kept)) save(ledger, head)
    for (const [number, days] of Object.entries(ledger.pulls)) {
      if (!say(number, comment(days))) continue
      console.log(`commented on #${number}`)
      // GitHub limits how fast comments may be added
      await new Promise((done) => setTimeout(done, 1500))
    }
  }
}

void main()
