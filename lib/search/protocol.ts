import type { SearchHit } from "./engine"

/** Messages between the page and the search worker. */
export type WorkerRequest =
  | { type: "init"; indexUrl: string }
  | { type: "query"; id: number; text: string }

export type WorkerResponse =
  | { type: "ready"; size: number }
  | { type: "failed"; message: string }
  | {
      type: "results"
      /** The query's id, so answers to an older keystroke can be dropped. */
      id: number
      stage: "keyword" | "hybrid"
      hits: SearchHit[]
      suggestion?: string
    }
