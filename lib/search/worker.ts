/**
 * The search worker: holds the index and answers queries off the main
 * thread, so typing never waits on search. Started by lib/search/client.ts
 * the first time the dialog opens.
 *
 * Every query is answered at once from the keyword index. When the
 * embedding model has been loaded, a second answer follows with the same
 * results re-ranked by meaning.
 */
import { createEngine, type SearchEngine } from "./engine"
import type { WorkerRequest, WorkerResponse } from "./protocol"
import { loadSemantic, type EmbedQuery } from "./semantic"
import type { SearchRecord } from "./types"

// A query shorter than this says too little to embed
const MIN_SEMANTIC_LENGTH = 3
const MAX_REMEMBERED_QUERIES = 50

const post = (message: WorkerResponse) => postMessage(message)

let engine: Promise<SearchEngine> | null = null
let embed: EmbedQuery | null = null
let semanticRequested = false
let latestQuery: { id: number; text: string } | null = null
let refining = false

// Backspacing and retyping should not embed the same text again
const remembered = new Map<string, Float32Array>()

async function load(indexUrl: string): Promise<SearchEngine> {
  const response = await fetch(indexUrl)
  if (!response.ok) {
    throw new Error(`Could not load the search index (${response.status})`)
  }
  const records: SearchRecord[] = await response.json()
  return createEngine(records)
}

/**
 * Sends the hybrid answer for the latest query. The model runs one text at
 * a time, so while it is busy only the newest query waits; the ones typed
 * in between are skipped.
 */
async function refine() {
  if (refining || !embed || !engine) return
  refining = true

  try {
    while (latestQuery) {
      const { id, text } = latestQuery
      latestQuery = null
      if (text.length < MIN_SEMANTIC_LENGTH) continue

      let vector = remembered.get(text)
      if (!vector) {
        vector = await embed(text)
        if (remembered.size >= MAX_REMEMBERED_QUERIES) remembered.clear()
        remembered.set(text, vector)
      }

      const hits = await (await engine).hybrid(text, vector)
      post({ type: "results", id, stage: "hybrid", hits })
    }
  } finally {
    refining = false
  }
}

async function answer(id: number, text: string) {
  if (!engine) return
  const { hits, suggestion } = await (await engine).keyword(text)
  post({ type: "results", id, stage: "keyword", hits, suggestion })

  latestQuery = { id, text }
  await refine()
}

async function startSemantic(baseUrl: string) {
  if (semanticRequested || !engine) return
  semanticRequested = true
  post({ type: "semantic", status: "loading" })

  try {
    embed = await loadSemantic(await engine, baseUrl)
    post({ type: "semantic", status: "ready" })
    // Whatever is in the box right now gets its refined answer
    await refine()
  } catch (error) {
    post({
      type: "semantic",
      status: "unavailable",
      detail: error instanceof Error ? error.message : String(error),
    })
  }
}

const fail = (error: unknown) =>
  post({
    type: "failed",
    message: error instanceof Error ? error.message : String(error),
  })

onmessage = (event: MessageEvent<WorkerRequest>) => {
  const request = event.data

  if (request.type === "init") {
    engine = load(request.indexUrl)
    engine.then((ready) => post({ type: "ready", size: ready.size }), fail)
  } else if (request.type === "query") {
    answer(request.id, request.text).catch(fail)
  } else if (request.type === "load-model") {
    startSemantic(request.baseUrl)
  }
}
