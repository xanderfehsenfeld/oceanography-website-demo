/**
 * The search worker: holds the index and answers queries off the main
 * thread, so typing never waits on search. Started by lib/search/client.ts
 * the first time the dialog opens.
 */
import { createEngine, type SearchEngine } from "./engine"
import type { WorkerRequest, WorkerResponse } from "./protocol"
import type { SearchRecord } from "./types"

const post = (message: WorkerResponse) => postMessage(message)

let engine: Promise<SearchEngine> | null = null

async function load(indexUrl: string): Promise<SearchEngine> {
  const response = await fetch(indexUrl)
  if (!response.ok) {
    throw new Error(`Could not load the search index (${response.status})`)
  }
  const records: SearchRecord[] = await response.json()
  return createEngine(records)
}

async function answer(id: number, text: string) {
  if (!engine) return
  const { hits, suggestion } = await (await engine).keyword(text)
  post({ type: "results", id, stage: "keyword", hits, suggestion })
}

onmessage = (event: MessageEvent<WorkerRequest>) => {
  const request = event.data

  if (request.type === "init") {
    engine = load(request.indexUrl)
    engine.then(
      (ready) => post({ type: "ready", size: ready.size }),
      (error) => post({ type: "failed", message: String(error?.message) })
    )
    return
  }

  if (request.type === "query") {
    answer(request.id, request.text).catch((error) =>
      post({ type: "failed", message: String(error?.message) })
    )
  }
}
