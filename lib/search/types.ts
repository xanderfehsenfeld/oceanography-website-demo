/**
 * What a React page says about itself, kept in a `search-meta.ts` next to its
 * `page.tsx`. One object feeds both the page's `metadata` (tab title, SEO) and
 * the search index, so the two cannot drift apart.
 *
 * It lives in its own file, not in `page.tsx`, so the build-time indexer can
 * import it in Node without pulling in client components.
 */
export interface PageSearchMeta {
  /** Short name, the same as the page's entry in `settings/documents.ts`. */
  title: string
  /** The page's `<h1>` when it is longer than `title`. */
  heading?: string
  description: string
  keywords: string[]
  /** The explanatory text shown on the page, as plain text. */
  body: string
}

export type SearchRecordType =
  | "article"
  | "tool"
  | "page"
  | "place"
  | "station"
  | "preset"

/** One searchable thing: a page, a section of a docs page, a station… */
export interface SearchRecord {
  /** Unique; the url, plus `~n` when a long section is split in parts. */
  id: string
  /** Where the result goes, with `#heading` for sections. */
  url: string
  type: SearchRecordType
  /** Page title. */
  title: string
  /** Heading of the section, absent on a page's opening record. */
  section?: string
  breadcrumb: string[]
  keywords: string[]
  body: string
}
