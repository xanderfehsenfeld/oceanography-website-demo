# Site search: requirements

Search that covers every page on the site, tolerates typos, and matches by meaning as
well as by word. It runs entirely in the browser: no search server, no hosted
service, no API key.

## Background

- Search today is a hand-written linear scan (`advanceSearch` in `lib/utils.ts`) over
  `public/search-data/documents.json`, which holds the 22 MDX pages under
  `contents/docs/`. The file is built by `scripts/content.ts` from a pre-commit hook
  and is committed.
- The React pages are not searchable: the home page and the seven interactive pages
  (five drifter pages, Observation Viewer, Stations). Searching "drifters" or
  "stations" finds only docs pages that happen to mention them.
- Interactive pages export no metadata, so they all share the site title in browser
  tabs and search engines.
- There is no typo tolerance in use (a Levenshtein helper exists but nothing calls
  it), and nothing matches by meaning: "low oxygen" does not find a page that only
  says "hypoxia".
- `lib/utils.ts` imports the 180 KB JSON at module level and also exports `cn()`,
  which 19 files import, so the search data is likely pulled into bundles that never
  open search.
- The UI (`components/navigation/search.tsx`) needs three characters before it
  searches, waits 300 ms, and inserts result snippets as raw HTML.

## 1. Coverage

**Story.** As a visitor, I want search to find any page or tool on the site, not only
the written articles.

1. Every route in `PageRoutes` (`lib/pageroutes.ts`) plus the home page is in the
   index. A test fails if a route has no index entry.
2. Interactive pages are indexed by title, description, keywords and the explanatory
   text shown on the page.
3. Long docs pages are indexed by section: a result links to the heading that
   matched (`/docs/...#heading`), and shows the page title plus the section title.
4. Other things worth finding are indexed as their own entries with deep links:
   - named water bodies from `map-layers` (opens a map at that place);
   - stations from `app/interactive/stations` (opens that station);
   - model variables and visualization presets (for example "bottom oxygen forecast"
     opens the forecast explorer with that variable), as those pages arrive.
5. Adding a page or an MDX file needs no manual index step beyond what is needed to
   add the page itself.

## 2. Matching

**Story.** As a visitor, I want to find things even if I misspell them or use
different words from the page.

1. **Typos.** A query within one edit of a word (two for words of eight letters or
   more) still matches: "salinty", "driffters", "Juan de Fucca".
2. **Prefix.** Results appear from the first character typed, matching word
   beginnings ("hyp" → hypoxia).
3. **Meaning.** A query matches content with the same meaning but different words.
   The evaluation set below must pass.
4. **Ranking.** Exact title matches rank first, then heading matches, then keyword
   and body matches. Semantic matches fill in after keyword matches of similar
   strength and never push an exact title match off the top.
5. **Domain terms.** Abbreviations and variable names map to their plain names: DO /
   dissolved oxygen, SST / sea surface temperature, chl / chlorophyll /
   phytoplankton, HAB / harmful algal bloom, NO3 / nitrate, TIC / DIC.
6. **Evaluation set.** A checked-in list of at least 30 query → expected page pairs
   (keyword, typo and meaning cases). The top result is correct for 80% and the
   expected page is in the top five for 95%. Examples:
   - "where does the water go" → a drifter page
   - "low oxygen" → bottom oxygen forecast, hypoxia content
   - "how do I download the data" → Data Access
   - "why are there two high tides" → tides background
   - "salinty puget sound" → Puget Sound salinity pages

## 3. Speed and loading

**Story.** As a visitor, I want results as I type, and I do not want search to slow
down pages where I never use it.

1. Keyword and fuzzy results render within 50 ms of a keystroke on a mid-range
   laptop, with no debounce delay visible to the user.
2. Nothing search-related is in the initial JavaScript of any page except the
   trigger button. The index loads on first focus/open (or on idle after load).
3. The keyword index is under 150 KB gzipped at the current content size.
4. Semantic matching loads in the background after the dialog opens. Until it is
   ready, keyword results are shown and nothing blocks. When it is ready, results
   update in place without the list jumping under the cursor: new results are added
   below the current selection unless the query changes.
5. The embedding model is downloaded once and cached by the browser. It is not
   downloaded on a data-saver connection (`navigator.connection.saveData`) or when
   the device reports under 4 GB of memory; search then stays keyword and fuzzy only.
6. Model inference runs off the main thread; typing never stutters.
7. No query text leaves the browser.

## 4. Interface

**Story.** As a visitor, I want to search from the keyboard and see why a result
matched.

1. Opens with `/` and `Ctrl/Cmd+K`; closes with Escape; focus returns to where it was.
2. Up/down move the selection, Enter opens it, and the first result is selected by
   default so Enter always works.
3. Each result shows: title, breadcrumb or type (Article, Interactive tool, Place,
   Station), and a snippet with the matched words marked. Snippets are rendered as
   text nodes, not injected HTML.
4. Results are grouped by type when there are more than five.
5. With an empty query, the dialog shows suggested destinations (the interactive
   tools first), not the full navigation tree.
6. "No results" suggests the nearest spelling and links to the Data Access and About
   pages.
7. Works with a screen reader: the input is a combobox with a listbox of results,
   the result count is announced.
8. Works on phones: full-height sheet, large touch targets.

## 5. Maintenance

1. Index generation is part of the build (and of `dev` start), so the committed
   `public/search-data/documents.json`, the committed `dist/scripts/*.mjs` and the
   pre-commit generation step can be removed.
2. Embeddings are cached by content hash, so a build only re-embeds sections that
   changed.
3. The build fails with a clear message if a page lacks a title or description.

## Out of scope

- Question answering or chat over the site content.
- Searching inside datasets (values, dates).
- Analytics on what people search for (would need a server or a third party).

## Open questions

1. Is a one-time download of about 25 MB for meaning-based search acceptable on
   desktop? The alternative is a smaller static-embedding model (about 8 MB, somewhat
   weaker) or keyword and fuzzy only plus a hand-kept synonym list.
2. Should the model file be served from this site (bigger deploy, no third party) or
   from the Hugging Face CDN (smaller deploy, third-party request)? This spec assumes
   self-hosted, because of requirement 3.7's spirit.
3. Should station and place results open the Puget Sound drifter map by default, or
   a dedicated map page?
