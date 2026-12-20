# Site search: design

## Overview

```
build time                                   browser
──────────                                   ───────
contents/docs/**/*.mdx ─┐                    search button (in every page bundle)
page searchMeta exports ─┼─► scripts/search/  │ open / focus
places.json, stations ───┘   build-index.ts   ▼
                               │             search worker (lazy)
                               ├─► public/search/index.json      ─► Orama: BM25 + typo tolerance   ─► results now
                               ├─► public/search/vectors.bin     ─┐
                               └─► public/search/meta.json        ├► Orama hybrid (after model loads) ─► results refined
                             public/models/<model>/ (self-hosted) ─┘
```

## Engine: Orama

`@orama/orama` is a small in-browser search library with BM25 full-text search, typo
tolerance (`tolerance`), prefix matching, field boosts, vector search and a `hybrid`
mode that combines the two with adjustable weights. One library covers requirements
2.1–2.4 and replaces `advanceSearch`, `calculateRelevance`, `searchMatch` and
`helperSearch` in `lib/utils.ts`.

Alternatives considered:

| Option | Why not |
| --- | --- |
| Pagefind | Excellent for static HTML, but it indexes built pages, and the interactive pages render almost nothing on the server (maps are `ssr: false`). No vector search. |
| MiniSearch / Fuse.js + separate vector code | Works, but hybrid ranking has to be hand-built. |
| Hosted (Algolia, Orama Cloud) | Ruled out: search must run in the browser with no service. |
| Vector search in `backend/` (pgvector) | Ruled out for the same reason; also adds cold-start latency. |

Before starting, confirm against the current Orama docs: the `hybrid` mode's
parameter names, index serialisation (`@orama/plugin-data-persistence`) and its
size for about 300 records.

## What gets indexed

One record per section:

```ts
interface SearchRecord {
  id: string            // "/docs/background/tides_background#spring-and-neap"
  url: string
  type: "article" | "tool" | "place" | "station" | "preset"
  title: string         // page title
  section?: string      // heading
  breadcrumb: string[]  // from PageRoutes
  keywords: string[]
  body: string          // plain text of the section
  embedding?: number[]  // stored separately, see below
}
```

Sources:

1. **MDX** (`contents/docs/**/*.mdx`): keep the existing remark pipeline in
   `scripts/content.ts` (frontmatter via gray-matter, MDX components stripped), but
   split on `##` and `###` headings into sections of roughly 100–300 words. Slugs for
   headings must match the ids the docs renderer produces (reuse the same slugger).
2. **React pages**: each page exports a typed object, and the page's `metadata` is
   derived from it, which also gives interactive pages real titles.

   ```ts
   // app/interactive/stations/search-meta.ts
   import type { PageSearchMeta } from "@/lib/search/types"
   export const searchMeta: PageSearchMeta = {
     title: "Stations",
     description: "Model output at mooring and tide-gauge stations…",
     keywords: ["mooring", "tide gauge", "time series"],
     body: "…the explanatory text shown beside the map…",
   }
   // page.tsx
   export const metadata = toMetadata(searchMeta)
   ```

   A separate `search-meta.ts` file (not an export from `page.tsx`) so the indexer
   can import it in Node without pulling in client components. The indexer walks
   `PageRoutes` and requires a `search-meta.ts` for every non-docs route; a missing
   one fails the build (requirements 1.1, 5.3). Where the page's visible text and
   `body` would otherwise be duplicated, the page renders its intro from `searchMeta`.
3. **Places**: from `public/data/places.json` (`map-layers`), one record each with
   aliases as keywords.
4. **Stations**: from `app/interactive/stations/stations.ts`.
5. **Presets**: a small hand-kept list in `settings/search-presets.ts`, added as
   visualization pages arrive.
6. **Synonyms** (requirement 2.5): `settings/search-synonyms.ts`, applied by
   expanding the query before the keyword search (Orama has no built-in synonym
   support in the open-source core; confirm). Semantic search covers most of these
   anyway; the list makes them work before the model loads.

## Embeddings

- **Model**: a small English sentence-embedding model with 384 dimensions that runs
  in transformers.js. Candidates: `Xenova/all-MiniLM-L6-v2` (about 23 MB quantised),
  `Xenova/bge-small-en-v1.5` (about 34 MB quantised, usually better retrieval),
  `Snowflake/snowflake-arctic-embed-xs` (about 23 MB). Pick by running the
  evaluation set (requirement 2.6) at build time with each. A static-embedding model
  (for example model2vec `potion-base-8M`, about 8 MB, no transformer inference) is
  the fallback if the download size is judged too large (open question 1).
- **Same model on both sides.** The build embeds records with
  `@huggingface/transformers` in Node; the browser embeds the query with the same
  package and the same quantised weights, so vectors are comparable. Pin the model
  revision.
- **Storage**: `public/search/vectors.bin`, a flat `Int8Array` (vectors normalised,
  scaled to int8), 384 bytes per record. 300 records is 115 KB. `meta.json` holds the
  model id, revision, dimension, and record order. Loaded and inserted into Orama's
  vector field after the keyword index is already answering queries.
- **Cache**: `.cache/search-embeddings.json` keyed by SHA-256 of
  `model revision + record text`, so unchanged sections are not re-embedded. In CI,
  cache the directory between runs.
- **Model hosting**: copy the model files to `public/models/<model>/` at build and
  set `env.localModelPath` / `env.allowRemoteModels = false` in the worker. Served
  with a long cache lifetime; the browser's Cache Storage keeps them.

## Browser side

`lib/search/` (new):

- `worker.ts`: a Web Worker holding the Orama instance and, later, the embedding
  pipeline. Messages: `init`, `query(text, id)`, `status`. Results carry the query id
  so stale answers are dropped.
- `client.ts`: starts the worker on first open, exposes `search(text)` as an async
  iterator or callback that fires once with keyword results and again with hybrid
  results.
- `useSearch.ts`: React hook used by the dialog; holds results, status
  (`keyword-only | loading-model | hybrid`), and selection.

Query flow:

1. Keystroke → `query` to the worker (no debounce; cancel by id).
2. Worker runs Orama full-text with `tolerance` by term length, prefix on the last
   term, boosts `title: 3, section: 2, keywords: 2, body: 1`. Replies in a few
   milliseconds.
3. If the model is ready and the query has at least 3 characters: embed the query
   (about 10–30 ms on WASM, less on WebGPU), run hybrid search, reply again.
4. Merge rule (requirement 3.4): exact title matches pinned first; the currently
   selected result keeps its position; additions go below.

Model loading (requirement 3.5): started when the dialog opens, skipped when
`navigator.connection?.saveData` is true or `navigator.deviceMemory < 4`. Prefer the
WebGPU backend when available, otherwise WASM. A small "Smart search loading… /
ready" indicator in the dialog footer.

## UI

Rework `components/navigation/search.tsx`:

- Use the shadcn `Command` component (cmdk) inside the existing `Dialog`: it provides
  the combobox/listbox roles, keyboard navigation and grouping (requirements 4.1–4.4,
  4.7). Disable its built-in filtering (`shouldFilter={false}`); Orama does the
  ranking.
- Snippets: the worker returns the snippet text and match ranges; the component
  renders `<mark>` elements. Remove `dangerouslySetInnerHTML`.
- Empty state: interactive tools, then recent pages.
- Global key handlers for `/` and `Ctrl/Cmd+K` in the navbar.

## Build integration

- `scripts/search/build-index.ts`, run with `tsx` (replaces the tsc-to-`dist` + sed
  step in `.husky/post-process.sh`).
- `package.json`: `"prebuild": "pnpm run search:index"`, and `dev` runs it once at
  start. `public/search/` is git-ignored.
- Remove after the switch: `public/search-data/documents.json`,
  `dist/scripts/**`, the generation step in `.husky/pre-commit`, and either remove or
  repoint `.github/workflows/documents-search-ci.yml` to run the index build and the
  evaluation set.
- `scripts/content.ts`: keep whatever else it generates (check for non-search
  outputs before deleting anything); move the MDX-to-text code into
  `scripts/search/mdx.ts`.

## Cleanup in `lib/utils.ts`

- Remove the `documents.json` import, `advanceSearch`, `calculateRelevance`,
  `searchMatch`, `helperSearch`, `search`, `highlight` once the new dialog is in.
- Leave `cn()` and unrelated helpers. This removes the search data from every bundle
  that imports `cn` (verify with the bundle analyzer before and after).

## Steps

1. `PageSearchMeta`, `search-meta.ts` for the eight React pages, `metadata` wired
   from it. Shippable on its own (better tab titles and SEO).
2. Indexer with sections and all sources; Orama keyword + typo search in a worker;
   new dialog. Remove the old search code and committed JSON. Shippable: fuzzy,
   whole-site search.
3. Evaluation set and script (`pnpm run search:eval`) reporting top-1 and top-5.
4. Embeddings at build, model in the browser, hybrid ranking, loading rules.
5. Places, stations and presets as they become available.

## Risks

- **Model download size** on slow connections: mitigated by lazy loading, the
  data-saver rule and keyword-first results; the static-embedding fallback is a
  config change.
- **Quantisation mismatch** between Node and browser runtimes can shift vectors
  slightly: use the same ONNX file and dtype on both sides; the evaluation script can
  run the browser path under Playwright or `onnxruntime-web` in Node to confirm.
- **Small corpus**: with about 300 short records, semantic ranking can surface
  loosely related sections. Keep the hybrid weight in favour of text (for example
  0.7 text / 0.3 vector) and require a minimum similarity; tune on the evaluation set.
- **Turbopack + workers + WASM**: confirm `new Worker(new URL(...), { type: "module" })`
  and the ONNX WASM assets load under Next 16 dev and production builds early in
  step 4.
- **Heading ids** must match the renderer, or section links land at the page top.

## Verification

- Unit (Vitest): MDX sectioning (headings, ids, stripped components); every
  `PageRoutes` entry has a record; synonym expansion; merge rule; snippet ranges.
- `pnpm run search:eval` meets the thresholds in requirement 2.6, in keyword-only
  and hybrid modes, and is run in CI.
- Bundle: compare `next build` output before and after; no search index in shared
  chunks; search worker and model only requested after opening the dialog (network
  panel).
- Manual: typo, prefix and meaning queries from the requirements; keyboard-only use;
  screen reader pass; phone layout; data-saver emulation (no model request);
  offline after first load.
