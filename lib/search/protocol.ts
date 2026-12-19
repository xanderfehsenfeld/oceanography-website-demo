import type { SearchModel } from "@/settings/search-model"

import type { SearchHit } from "./engine"

/** public/search/meta.json: whether, and how, the records were embedded. */
export type SearchMeta =
  | { semantic: false }
  | {
      semantic: true
      model: SearchModel
      /** Where the WebAssembly runtime is, under /models/. */
      runtime: string
      /** Record ids, in the order of the vectors in vectors.bin. */
      ids: string[]
    }

/**
 * Meaning-based search: not asked for, on its way, working, or not
 * available (no embeddings in this build, or the model failed to load).
 */
export type SemanticStatus = "off" | "loading" | "ready" | "unavailable"

/** Messages between the page and the search worker. */
export type WorkerRequest =
  | { type: "init"; indexUrl: string }
  /** Fetch the embeddings and the model; `baseUrl` is the site's origin. */
  | { type: "load-model"; baseUrl: string }
  | { type: "query"; id: number; text: string }

export type WorkerResponse =
  | { type: "ready"; size: number }
  | { type: "failed"; message: string }
  | { type: "semantic"; status: SemanticStatus; detail?: string }
  | {
      type: "results"
      /** The query's id, so answers to an older keystroke can be dropped. */
      id: number
      stage: "keyword" | "hybrid"
      hits: SearchHit[]
      suggestion?: string
    }
