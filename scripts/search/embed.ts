/**
 * Build-time side of meaning-based search: fetches the model files and
 * turns search records into vectors, with a cache so a build only embeds
 * the records whose text changed.
 */
import { createHash } from "crypto"
import { existsSync, promises as fs } from "fs"
import { createRequire } from "module"
import path from "path"

import { MODEL_FILES, RUNTIME, type SearchModel } from "@/settings/search-model"

import type { SearchRecord } from "@/lib/search/types"

export const modelsDir = path.join(process.cwd(), "public", "models")
const cacheFile = path.join(process.cwd(), ".cache", "search-embeddings.json")

const HUB = "https://huggingface.co"
const DOWNLOAD_TIMEOUT_MS = 120_000

/** What is embedded for a record: its title, heading and text. */
export function embeddingText(record: SearchRecord): string {
  return [record.title, record.section ?? "", record.body]
    .filter(Boolean)
    .join(". ")
}

/**
 * Stations are left out: forty-one records that differ only by name carry
 * no meaning to match, and would only add noise.
 */
export const isEmbedded = (record: SearchRecord) => record.type !== "station"

// The revision is part of the path, so a browser that cached one revision
// never mixes it with vectors made by another
export const modelDir = (model: SearchModel) =>
  path.join(modelsDir, model.id, model.revision)

export const hasModel = (model: SearchModel) =>
  MODEL_FILES.every((file) => existsSync(path.join(modelDir(model), file)))

/**
 * Downloads the model's files into public/models/<id>/<revision>/ unless they are
 * already there. Throws when the Hub cannot be reached.
 */
export async function fetchModel(model: SearchModel): Promise<void> {
  for (const file of MODEL_FILES) {
    const target = path.join(modelDir(model), file)
    if (existsSync(target)) continue

    const url = `${HUB}/${model.id}/resolve/${model.revision}/${file}`
    const response = await fetch(url, {
      signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
    })
    if (!response.ok) {
      throw new Error(`${url} answered ${response.status}`)
    }

    await fs.mkdir(path.dirname(target), { recursive: true })
    // Written under another name first: a half-downloaded file must never
    // look like a model
    const partial = `${target}.part`
    await fs.writeFile(partial, Buffer.from(await response.arrayBuffer()))
    await fs.rename(partial, target)
  }
}

/**
 * Copies the ONNX Runtime WebAssembly build from node_modules into
 * public/models/runtime/<version>/, so the site serves it itself
 * (transformers.js would otherwise fetch it from a CDN). Returns that path
 * relative to /models/.
 */
export async function copyRuntime(): Promise<string> {
  const fromProject = createRequire(path.join(process.cwd(), "package.json"))
  // onnxruntime-web is transformers.js's dependency, not ours: resolve it
  // from there
  const fromLibrary = createRequire(
    fromProject.resolve("@huggingface/transformers")
  )
  const dist = path.dirname(fromLibrary.resolve("onnxruntime-web"))
  const { version } = JSON.parse(
    await fs.readFile(path.join(dist, "..", "package.json"), "utf-8")
  )

  const runtime = `runtime/${version}`
  const target = path.join(modelsDir, runtime)
  await fs.mkdir(target, { recursive: true })
  for (const file of [RUNTIME.wasmFactory, RUNTIME.wasmBinary]) {
    if (existsSync(path.join(target, file))) continue
    await fs.copyFile(path.join(dist, file), path.join(target, file))
  }
  return runtime
}

export type Embedder = (texts: string[]) => Promise<number[][]>

/** Loads the model in Node from public/models; vectors come normalised. */
export async function createEmbedder(model: SearchModel): Promise<Embedder> {
  const { env, pipeline } = await import("@huggingface/transformers")
  env.allowLocalModels = true
  env.allowRemoteModels = false

  // A directory in place of a model id: the library reads the files there
  const extract = await pipeline("feature-extraction", modelDir(model), {
    dtype: model.dtype,
  })

  return async (texts) => {
    const vectors: number[][] = []
    // One at a time: batching pads to the longest text, which is slower
    // on CPU for records of very different lengths
    for (const text of texts) {
      const output = await extract(text, {
        pooling: model.pooling,
        normalize: true,
      })
      vectors.push(Array.from(output.data as Float32Array))
    }
    return vectors
  }
}

/** A unit vector as int8: a quarter of the bytes, the same ranking. */
export function quantise(vector: number[]): number[] {
  return vector.map((value) =>
    Math.max(-127, Math.min(127, Math.round(value * 127)))
  )
}

const cacheKey = (model: SearchModel, text: string) =>
  createHash("sha256")
    .update(`${model.id}@${model.revision}:${model.dtype}\n${text}`)
    .digest("hex")

/**
 * Int8 vectors for the records, in order. Only texts not in
 * .cache/search-embeddings.json are embedded; the model is not even loaded
 * when nothing changed.
 */
export async function embedRecords(
  records: SearchRecord[],
  model: SearchModel
): Promise<{ vectors: number[][]; embedded: number }> {
  let cache: Record<string, number[]> = {}
  try {
    cache = JSON.parse(await fs.readFile(cacheFile, "utf-8"))
  } catch {
    // No cache yet, or an unreadable one: embed everything
  }

  const texts = records.map(embeddingText)
  const keys = texts.map((text) => cacheKey(model, text))
  const missing = keys
    .map((key, index) => ({ key, index }))
    .filter(({ key }) => !cache[key])

  if (missing.length > 0) {
    const embed = await createEmbedder(model)
    const fresh = await embed(missing.map(({ index }) => texts[index]))
    missing.forEach(({ key }, i) => {
      cache[key] = quantise(fresh[i])
    })
  }

  // Keep only what this build used, so the cache does not grow for ever
  const kept: Record<string, number[]> = {}
  keys.forEach((key) => {
    kept[key] = cache[key]
  })
  await fs.mkdir(path.dirname(cacheFile), { recursive: true })
  await fs.writeFile(cacheFile, JSON.stringify(kept))

  return { vectors: keys.map((key) => kept[key]), embedded: missing.length }
}
