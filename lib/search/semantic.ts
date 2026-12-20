/**
 * The browser side of meaning-based search, run inside the search worker:
 * loads the embeddings the build made and the model that made them, and
 * turns a query into a vector comparable with them.
 *
 * transformers.js, its WebAssembly runtime and the model are fetched only
 * when `loadSemantic` is called, and from this site (/models/…), never from
 * a third party.
 */
import { RUNTIME } from "@/settings/search-model"

import type { SearchEngine } from "./engine"
import type { SearchMeta } from "./protocol"

export type EmbedQuery = (text: string) => Promise<Float32Array>

/**
 * Returns a function that embeds a query, or throws when this build has no
 * embeddings or the model cannot be loaded. Search stays keyword-only then.
 */
export async function loadSemantic(
  engine: SearchEngine,
  baseUrl: string
): Promise<EmbedQuery> {
  const at = (path: string) => new URL(path, baseUrl).href

  const meta: SearchMeta = await (await fetch(at("/search/meta.json"))).json()
  if (!meta.semantic) throw new Error("This build has no embeddings")
  const { model, ids, runtime } = meta

  const vectors = await (await fetch(at("/search/vectors.bin"))).arrayBuffer()
  if (vectors.byteLength !== ids.length * model.dimension) {
    throw new Error("vectors.bin does not match meta.json")
  }

  const { env, pipeline } = await import("@huggingface/transformers")

  // The library's "remote" host is this site: /models/<id>/<revision>/. (Its
  // local-path mode cannot be used with a URL: it then finds no tokenizer.)
  // It keeps what it downloads in Cache Storage, so the model is fetched
  // once per browser.
  env.allowLocalModels = false
  env.allowRemoteModels = true
  env.remoteHost = at("/models/")
  // The revision is written out: the library's own {revision} is not
  // passed to every request it makes
  env.remotePathTemplate = `{model}/${model.revision}/`

  const wasm = env.backends.onnx.wasm
  if (wasm) {
    // Self-hosted runtime, in place of the library's default CDN
    wasm.wasmPaths = {
      mjs: at(`/models/${runtime}/${RUNTIME.wasmFactory}`),
      wasm: at(`/models/${runtime}/${RUNTIME.wasmBinary}`),
    }
    // More threads need cross-origin isolation headers the site does not
    // send; one is plenty for a single short sentence
    wasm.numThreads = 1
  }

  const extract = await pipeline("feature-extraction", model.id, {
    dtype: model.dtype,
    device: "wasm",
  })

  const embed: EmbedQuery = async (text) => {
    const output = await extract(model.queryPrefix + text, {
      pooling: model.pooling,
      normalize: true,
    })
    return output.data as Float32Array
  }

  // Run once so the first real query does not pay for warm-up, and so a
  // model that cannot run fails here rather than mid-search
  await embed("warm up")

  engine.setVectors(new Int8Array(vectors), model.dimension, ids, model)
  return embed
}
