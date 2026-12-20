import { existsSync, promises as fs } from "fs"
import path from "path"

import { searchPresets } from "@/settings/search-presets"

import { PageRoutes } from "@/lib/pageroutes"
import type { SearchRecord } from "@/lib/search/types"
import stations from "@/app/interactive/stations/stations"

import { parseMdx } from "./mdx"
import { loadReactPages } from "./pages"

const docsDir = path.join(process.cwd(), "contents/docs")
const placesFile = path.join(process.cwd(), "public/data/places.json")

const STATIONS_HREF = "/interactive/stations"

async function findMdxFiles(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true })
  const nested = await Promise.all(
    entries.map((entry) => {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) return findMdxFiles(full)
      return entry.name.endsWith(".mdx") ? [full] : []
    })
  )
  return nested.flat().sort()
}

/** contents/docs/a/b/index.mdx → /docs/a/b */
function docsHref(file: string): string {
  const relative = path.relative(docsDir, file).replace(/\\/g, "/")
  const withoutFile = relative.replace(/(^|\/)index\.mdx$/, "")
  return `/docs/${withoutFile.replace(/\.mdx$/, "")}`.replace(/\/$/, "")
}

/** One record per section of every MDX file under contents/docs. */
export async function mdxRecords(): Promise<SearchRecord[]> {
  const files = await findMdxFiles(docsDir)
  const records: SearchRecord[] = []

  for (const file of files) {
    const href = docsHref(file)
    const shown = path.relative(process.cwd(), file)
    const route = PageRoutes.find((it) => it.href === href)
    const doc = parseMdx(await fs.readFile(file, "utf-8"))

    const title = doc.title || route?.title
    if (!title || !doc.description) {
      throw new Error(
        `Search index: ${shown} needs a title and a description in its frontmatter.`
      )
    }

    const breadcrumb = route?.breadCrumb.slice(0, -1) ?? []

    // The page itself: what a title or description match should open. It
    // carries the text before the first heading (all of it on a short page).
    const opening = doc.sections.filter((section) => !section.heading)
    records.push({
      id: href,
      url: href,
      type: "article",
      title,
      breadcrumb,
      // The sidebar may name the page differently from its own title
      keywords:
        route && route.title !== title
          ? [route.title, ...doc.keywords]
          : doc.keywords,
      body: [doc.description, opening[0]?.text ?? ""].join(" ").trim(),
    })

    for (const section of doc.sections) {
      if (!section.heading && section.part === 1) continue
      const url = section.anchor ? `${href}#${section.anchor}` : href
      records.push({
        id: section.part > 1 ? `${url}~${section.part}` : url,
        url,
        type: "article",
        title,
        section: section.heading,
        breadcrumb,
        keywords: [],
        body: section.text,
      })
    }
  }

  return records
}

/** The home page and the interactive tools, from their search-meta.ts. */
export async function pageRecords(): Promise<SearchRecord[]> {
  const pages = await loadReactPages()

  return pages.map(({ href, breadcrumb, meta }) => ({
    id: href,
    url: href,
    type: href === "/" ? "page" : "tool",
    title: meta.title,
    breadcrumb: breadcrumb.slice(0, -1),
    keywords: [...(meta.heading ? [meta.heading] : []), ...meta.keywords],
    body: [meta.description, meta.body].join(" ").trim(),
  }))
}

/** One record per validation station; the link opens that station's plot. */
export function stationRecords(): SearchRecord[] {
  const stationsRoute = PageRoutes.find((it) => it.href === STATIONS_HREF)
  const breadcrumb = stationsRoute?.breadCrumb ?? ["Stations"]

  return stations.map((station) => {
    const url = `${STATIONS_HREF}?station=${encodeURIComponent(station.sta)}`
    return {
      id: url,
      url,
      type: "station",
      title: station.longname,
      breadcrumb,
      keywords: [station.sta],
      body: `Station ${station.sta}: model compared with observed water properties (CTD and bottle casts).`,
    }
  })
}

interface PlaceFeature {
  id?: string | number
  properties?: {
    name?: string
    kind?: string
    aliases?: string[]
    label?: [number, number]
    view?: { lat: number; lng: number; zoom: number }
  }
}

// Places on the outer coast open the Willapa & Grays map (specs README,
// "Decisions"); everything else opens the Puget Sound one.
const isOuterCoast = (lat: number, lng: number) => lat < 47.3 && lng < -123.6

/**
 * Named water bodies from `public/data/places.json`, the GeoJSON
 * FeatureCollection the map-layers spec defines. The file does not exist yet,
 * so this returns nothing until it does; no other change is needed then.
 *
 * The links carry `lat`, `lng` and `zoom`. The drifter maps do not read
 * those yet (camera-in-URL is part of the map work).
 */
export async function placeRecords(): Promise<SearchRecord[]> {
  if (!existsSync(placesFile)) return []

  const collection: { features?: PlaceFeature[] } = JSON.parse(
    await fs.readFile(placesFile, "utf-8")
  )

  return (collection.features ?? []).flatMap((feature) => {
    const { name, kind, aliases = [], label, view } = feature.properties ?? {}
    if (!name) return []

    const lat = view?.lat ?? label?.[1]
    const lng = view?.lng ?? label?.[0]
    if (lat === undefined || lng === undefined) return []

    const map = isOuterCoast(lat, lng)
      ? "/interactive/drifters/willapaandgrays"
      : "/interactive/drifters/pugetsound"
    const query = new URLSearchParams({
      lat: String(lat),
      lng: String(lng),
      ...(view ? { zoom: String(view.zoom) } : {}),
    })
    const url = `${map}?${query}`

    return [
      {
        id: `place:${feature.id ?? name}`,
        url,
        type: "place" as const,
        title: name,
        breadcrumb: ["Places"],
        keywords: aliases,
        body: kind ? `${name} (${kind})` : name,
      },
    ]
  })
}

/** Hand-kept shortcuts into the tools, from settings/search-presets.ts. */
export function presetRecords(): SearchRecord[] {
  return searchPresets.map((preset) => ({
    id: `preset:${preset.url}`,
    url: preset.url,
    type: "preset",
    title: preset.title,
    breadcrumb: preset.breadcrumb ?? [],
    keywords: preset.keywords ?? [],
    body: preset.description,
  }))
}

/**
 * Everything the site can be searched for. A new kind of entry is a new
 * function here that returns records.
 */
export async function collectRecords(): Promise<SearchRecord[]> {
  const groups = await Promise.all([
    pageRecords(),
    mdxRecords(),
    stationRecords(),
    placeRecords(),
    presetRecords(),
  ])
  const records = groups.flat()

  const seen = new Set<string>()
  for (const record of records) {
    if (seen.has(record.id)) {
      throw new Error(`Search index: two records share the id ${record.id}`)
    }
    seen.add(record.id)
  }

  return records
}
