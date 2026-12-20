/**
 * The sentence-embedding model behind meaning-based search. The build embeds
 * every search record with it, and the browser embeds the query with the
 * same files, so the two sets of vectors are comparable.
 *
 * The weights are not in git. `pnpm run search:index` downloads them once
 * into `public/models/<id>/<revision>/` (git-ignored), and the
 * site serves them from there. Without them search is keyword and
 * typo-tolerant only.
 */
export interface SearchModel {
  /** Hugging Face repository. */
  id: string
  /** Commit of that repository: the vectors are only valid for one. */
  revision: string
  /** transformers.js `dtype`; "q8" is `onnx/model_quantized.onnx`. */
  dtype: "q8"
  dimension: number
  pooling: "mean" | "cls"
  /** Some retrieval models want the query (not the documents) prefixed. */
  queryPrefix: string
  /**
   * Cosine similarity below which a record is not counted as related. Each
   * model has its own scale (unrelated texts score about 0.1 with MiniLM
   * and about 0.5 with the other two), so this is set per model.
   */
  minSimilarity: number
  /** Share of a hybrid score that comes from the words, for 2+ word queries. */
  textWeight: number
}

const RETRIEVAL_PREFIX =
  "Represent this sentence for searching relevant passages: "

/** The models compared by `pnpm run search:eval --models`. */
export const candidateModels: SearchModel[] = [
  {
    id: "Xenova/all-MiniLM-L6-v2",
    revision: "751bff37182d3f1213fa05d7196b954e230abad9",
    dtype: "q8",
    dimension: 384,
    pooling: "mean",
    queryPrefix: "",
    minSimilarity: 0.35,
    textWeight: 0.4,
  },
  {
    id: "Xenova/bge-small-en-v1.5",
    revision: "ea104dacec62c0de699686887e3f920caeb4f3e3",
    dtype: "q8",
    dimension: 384,
    pooling: "cls",
    queryPrefix: RETRIEVAL_PREFIX,
    minSimilarity: 0.55,
    textWeight: 0.4,
  },
  {
    id: "Snowflake/snowflake-arctic-embed-xs",
    revision: "d8c86521100d3556476a063fc2342036d45c106f",
    dtype: "q8",
    dimension: 384,
    pooling: "cls",
    queryPrefix: RETRIEVAL_PREFIX,
    minSimilarity: 0.55,
    textWeight: 0.4,
  },
]

/**
 * The one the site uses: the best on the evaluation set, and no larger than
 * the smallest (23 MB). `minSimilarity` and `textWeight` were tuned on the
 * same set; see "Search" in README.md for the numbers.
 */
export const searchModel: SearchModel = candidateModels[2]

/** Files of a model repository that inference needs. */
export const MODEL_FILES = [
  "config.json",
  "tokenizer.json",
  "tokenizer_config.json",
  "onnx/model_quantized.onnx",
]

/**
 * ONNX Runtime's WebAssembly build, which runs the model in the browser.
 * The build copies it from node_modules to /models/runtime/<version>/ so
 * the site serves it itself. The plain (CPU) build: the WebGPU one is twice
 * the size, and embedding one short query takes milliseconds without it.
 */
export const RUNTIME = {
  wasmFactory: "ort-wasm-simd-threaded.mjs",
  wasmBinary: "ort-wasm-simd-threaded.wasm",
}
