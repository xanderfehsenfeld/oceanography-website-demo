/**
 * Builds what the browser's search worker loads, into public/search/
 * (git-ignored):
 *
 *   index.json   the records: keyword and typo-tolerant search
 *   vectors.bin  one int8 embedding per record, for meaning-based search
 *   meta.json    which model made the vectors, and their order
 *
 * Run by `pnpm run search:index`, and by next.config.mjs when `next dev` or
 * `next build` starts. Fails, with the file to fix, when a page has no title
 * or description.
 *
 * The embedding model is downloaded once into public/models/ (git-ignored).
 * If it cannot be (no network), or SEARCH_SEMANTIC=0 is set, only
 * index.json is written and the site searches by keyword alone.
 */
import { promises as fs } from "fs"
import path from "path"
import { gzipSync } from "zlib"

import { searchModel } from "@/settings/search-model"

import type { SearchMeta } from "@/lib/search/protocol"

import { copyRuntime, embedRecords, fetchModel, isEmbedded } from "./embed"
import { collectRecords } from "./sources"

const outputDir = path.join(process.cwd(), "public", "search")

const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`

async function main() {
  const records = await collectRecords()

  await fs.mkdir(outputDir, { recursive: true })
  const json = JSON.stringify(records)
  await fs.writeFile(path.join(outputDir, "index.json"), json)

  const counts: Record<string, number> = {}
  records.forEach((record) => {
    counts[record.type] = (counts[record.type] ?? 0) + 1
  })
  console.log(
    `Search index: ${records.length} records (${Object.entries(counts)
      .map(([type, count]) => `${count} ${type}`)
      .join(", ")}), ${kb(json.length)}, ${kb(gzipSync(json).length)} gzipped`
  )

  let meta: SearchMeta = { semantic: false }

  // Vectors from an earlier build must not outlive the decision made now
  await fs.rm(path.join(outputDir, "vectors.bin"), { force: true })

  if (process.env.SEARCH_SEMANTIC === "0") {
    console.log("Search index: SEARCH_SEMANTIC=0, keyword search only")
  } else {
    try {
      await fetchModel(searchModel)
      const runtime = await copyRuntime()

      const embedded = records.filter(isEmbedded)
      const { vectors, embedded: fresh } = await embedRecords(
        embedded,
        searchModel
      )
      await fs.writeFile(
        path.join(outputDir, "vectors.bin"),
        new Int8Array(vectors.flat())
      )
      meta = {
        semantic: true,
        model: searchModel,
        runtime,
        ids: embedded.map((record) => record.id),
      }
      console.log(
        `Search index: ${embedded.length} embeddings with ${searchModel.id} (${fresh} new, ${embedded.length - fresh} from cache), ${kb(embedded.length * searchModel.dimension)}`
      )
    } catch (error) {
      // Meaning-based search is an extra: a build without network still works
      console.warn(
        `Search index: no embeddings, search will be keyword only (${error instanceof Error ? error.message : error})`
      )
    }
  }

  await fs.writeFile(path.join(outputDir, "meta.json"), JSON.stringify(meta))
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
