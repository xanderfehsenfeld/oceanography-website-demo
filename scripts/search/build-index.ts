/**
 * Builds the search index: `public/search/index.json`, the records the
 * browser's search worker loads on first use. Run by `pnpm run search:index`,
 * which `dev` and `build` run first.
 *
 * Fails, with the file to fix, when a page has no title or description.
 */
import { promises as fs } from "fs"
import path from "path"
import { gzipSync } from "zlib"

import { collectRecords } from "./sources"

const outputDir = path.join(process.cwd(), "public", "search")

async function main() {
  const records = await collectRecords()

  await fs.mkdir(outputDir, { recursive: true })
  const json = JSON.stringify(records)
  await fs.writeFile(path.join(outputDir, "index.json"), json)

  const counts: Record<string, number> = {}
  records.forEach((record) => {
    counts[record.type] = (counts[record.type] ?? 0) + 1
  })
  const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`
  console.log(
    `Search index: ${records.length} records (${Object.entries(counts)
      .map(([type, count]) => `${count} ${type}`)
      .join(", ")}), ${kb(json.length)}, ${kb(gzipSync(json).length)} gzipped`
  )
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(1)
})
