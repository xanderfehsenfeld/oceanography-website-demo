/**
 * Packs the Observations Viewer's bottle files for the backend's assistant:
 *
 *   pnpm run samples:build
 *
 * Reads public/data/combined_bottle_* and writes every cast, with what was
 * measured and what the model has at the same place, depth and time, to
 * backend/world/data/samples.json.gz (read by world/ask/samples.py). Run it
 * again when those files change.
 */
import { promises as fs } from "fs"
import { gzipSync } from "zlib"

import {
  FIELDS,
  parseBottles,
  parseCasts,
  sourceName,
  START_YEAR,
  YEAR_COUNT,
} from "../../app/interactive/observationsviewer/observations"

const OUT = "backend/world/data/samples.json.gz"
const MODEL = "cas7_t0_x4b"

const readJson = async (year: number, kind: string) =>
  JSON.parse(
    await fs.readFile(
      `public/data/combined_bottle_${year}_${MODEL}_${kind}.json`,
      "utf-8"
    )
  )
const rounded = (x: number, digits: number) =>
  Number.isFinite(x) ? +x.toFixed(digits) : null

async function main() {
  const sources: string[] = []
  const casts: unknown[] = []
  for (let year = START_YEAR; year < START_YEAR + YEAR_COUNT; year++) {
    const [info, measured, model] = await Promise.all(
      ["info", "obs", "mod"].map((kind) => readJson(year, kind))
    )
    const bottles = parseBottles(year, measured, model)
    for (const cast of parseCasts(year, info)) {
      const data = bottles.get(cast.id)
      if (!data) continue
      const source = sourceName(data.source)
      if (!sources.includes(source)) sources.push(source)
      casts.push([
        rounded(cast.lat, 4),
        rounded(cast.lng, 4),
        new Date(cast.time).toISOString().slice(0, 10),
        sources.indexOf(source),
        cast.station,
        // By field, in the order of `fields`: depths, measured, modelled
        FIELDS.map(({ key }) => {
          const profile = data.profiles[key]
          return profile
            ? [
                profile.depth.map((z) => rounded(z, 1)),
                profile.value.map((v) => rounded(v, 2)),
                profile.value.map((_, i) =>
                  rounded(profile.model?.[i] ?? NaN, 2)
                ),
              ]
            : null
        }),
      ])
    }
  }
  const json = JSON.stringify({
    fields: FIELDS.map(({ key, units }) => ({ key, units })),
    sources,
    casts,
  })
  const packed = gzipSync(json, { level: 9 })
  await fs.writeFile(OUT, packed)
  console.log(
    `${OUT}: ${casts.length} casts, ${Math.round(packed.length / 1000)} kB`
  )
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
