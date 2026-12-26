# oceanography-website-demo

[![AI tokens written](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2Fxanderfehsenfeld%2Foceanography-website-demo%2Fai-tokens%2Fbadge.json)](#ai-tokens)

oceanography-website-demo is a [nextjs](https://nextjs.org/) app with some server-side-rendering. The content of the app is re-implementation of the static html website [LiveOcean](https://faculty.washington.edu/pmacc/LO/LiveOcean.html). the codebase began with the next.js template ["Documents"](https://github.com/rubixvi/rubix-documents).

## Repository layout

| Path | What | Deploys |
|---|---|---|
| `/` (root) | The Next.js website | Netlify (via the `production-netlify` branch) and GitHub Pages |
| `backend/` | The Django + GeoDjango data service ([README](backend/README.md)), formerly [liveocean-data-service](https://github.com/xanderfehsenfeld/liveocean-data-service) | Google Cloud Run, on every push to `main` that changes `backend/` |

Each half's CI runs only when its own files change.

The ocean data pipeline that prepares data for the Marine Heatwaves and Daily
Ocean Surface Explorer pages also lives in the backend, in
[`backend/oceanpipe/`](backend/oceanpipe/README.md).

---

## Quick Start

### Installation

```bash
git clone https://github.com/xanderfehsenfeld/oceanography-website-demo
cd oceanography-website-demo
pnpm install
pnpm run dev
```

Visit [http://localhost:3000](http://localhost:3000) to view your project locally.

**For production:**

```bash
pnpm run build
pnpm run start
```



## Developing the website and backend together

By default the website talks to the deployed backend, so `pnpm run dev` is all
you need for front-end work. To work on both halves at once, run the backend
locally and point the website at it.

**1. Start the backend** (needs Docker):

```bash
cd backend
cp .env.example .env        # first time only: local-only settings
docker compose up --build   # database + API on http://localhost:8080
```

Or from the repository root: `pnpm run dev:backend`. Code changes in
`backend/` reload automatically. More ways to run it (without Docker, against
Cloud SQL) are in [backend/README.md](backend/README.md).

**2. Start the website against it:**

```bash
pnpm run dev:local          # same as: BACKEND_URL=http://localhost:8080 pnpm run dev
```

`BACKEND_URL` decides where `/api/forecast/drifters/…` is proxied (see
`next.config.mjs`). To make it stick, copy `.env.example` to `.env.local` and
uncomment it there.

**3. Check the two are talking:** open
<http://localhost:3000/api/forecast/drifters/PS_tracks.json-PS_times.json>.
The request shows up in the `docker compose` log, and the first one takes a
few seconds while the backend fetches the forecast from LiveOcean.

### The home page's pictures and clips

The pictures and hover clips on the home page are taken from the site itself
and kept in `public/home/`. After changing how a tool looks, make them again:

```bash
pnpm run dev                       # in another terminal
pnpm run home:media                # everything (about 15 minutes)
pnpm run home:media currents ask   # only these
```

The names, the camera of each clip and what happens in it are in
`scripts/home-media/recipes.ts`. It needs `ffmpeg`, Playwright's Chromium
(`pnpm exec playwright install chromium`) and a real GPU. Don't edit the code
while it films: a hot reload spoils the clip being made.

### Ocean data for the explorer pages

The Marine Heatwaves, Daily Ocean Surface Explorer and Hypoxia Tracker pages
(`/interactive/ocean/…`) read data prepared by the pipeline in
`backend/oceanpipe/`. By default they read what the `ocean-pipeline` Cloud
Run job wrote to a public bucket, so the pages work without any setup.

To try changes to the pipeline, run it on your machine (needs
[uv](https://docs.astral.sh/uv/)) and point the site at its output:

```bash
pnpm run ocean:data         # ~1 hour in total; writes public/data/ocean/ (git-ignored)
NEXT_PUBLIC_OCEAN_DATA_BASE=/data/ocean pnpm run dev
```

When and how the pipeline runs in the cloud is described in
[backend/oceanpipe/README.md](backend/oceanpipe/README.md). The daily maps
themselves are read straight from the model output on `s3.kopah.uw.edu`,
through the `/api/cas7/` proxy. Playing through time uses prerendered
half-resolution frames (`surface/frames/`, the pipeline's last step) where
they exist, and whole days where they do not.

### Environment variables

| Variable | Default | What it does |
|---|---|---|
| `BACKEND_URL` | the deployed Cloud Run service | Backend that `/api/forecast/drifters/…` and `/api/ask` are proxied to. In a production build the browser reads the assistant's answers from it directly, as Netlify cuts a response off after 30 seconds |
| `NEXT_PUBLIC_OCEAN_DATA_BASE` | the `oceanography-gis-ocean-data` bucket | Where the ocean pipeline's output is read from; `/data/ocean` for output generated locally |
| `NEXT_PUBLIC_TERRAIN_TILES_URL` | self-hosted bare-earth tiles | Another copy of our own elevation tiles (`…/{z}/{x}/{y}.bin`; the tile set's `manifest.json` names its real files), such as a local build from `tiles/terrain`; a production build ignores other hosts |
| `NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN` | none: nothing is recorded | PostHog's public project token (`phc_…`). With it, visitors are asked whether their visit may be recorded |
| `NEXT_PUBLIC_POSTHOG_HOST` | `https://us.i.posthog.com` | `https://eu.i.posthog.com` for a project in the EU |

### Visitor analytics

PostHog (`lib/analytics/`) records visits, with replays that include the maps,
only of visitors who allow it in the banner or in Settings; its code is not
loaded for others. Session replay must also be switched on in the PostHog
project. All typing is masked in replays but the question in Ask the Data. That
page also sends `ask_question`, then `ask_answer`, `ask_failed` or `ask_stopped`,
and `ask_scene_opened`, `ask_place_opened` and `ask_feedback`
(`app/interactive/ask/askEvents.ts`). What is recorded is told on `/privacy`:
keep that page true when you change this.

### Tests

```bash
pnpm run test -- --run                      # website unit tests (Vitest)
cd backend && uv run python manage.py test  # backend tests (needs the database running)
cd backend && uv run --group pipeline python -m unittest discover -s oceanpipe/tests
```

---

## Overview

the Web app is built using the following:

* **Next.js** and **React** as the framework
* **Tailwind CSS** to manage styling
* **TypeScript**
* **deck.gl** to render the interactive maps on the GPU (3D terrain, a vector basemap, drifters, tracks and ocean fields), and **d3.js** for charts, axes and the Observation Viewer.
* **SWR** for client-side data fetching.
* **remark-mdx** for handling markdown pages.
* **Vitest**, **Testing Library** and **Storybook** for tests and component stories.

### Common commands

```bash
pnpm run dev            # dev server on http://localhost:3000
pnpm run lint           # ESLint
pnpm run test -- --run  # Vitest, single run
pnpm run places:build   # rebuild public/data/places.json (map place names)
pnpm run regions:build  # rebuild public/data/water-regions.bin (which water a point is in)
pnpm run storybook      # Storybook on http://localhost:6006
```

---

## Features

### Interactive tools

- Drifter forecasts for Puget Sound and for Willapa Bay & Grays Harbor: simulated drifters moving with the forecast currents, with a time slider, playback, and a 2D/3D map
- Drifter pathways: where the water passing through a chosen spot comes from and goes to
- Stations: model output at mooring and tide-gauge locations
- Daily Ocean Surface Explorer: daily surface temperature, salinity, oxygen, phytoplankton and nitrate, 2013–2024
- Observation Viewer: bottle observations compared with the model

Every drifter, pathways and stations map names the water bodies on it (Strait of Juan de Fuca, Hood Canal, Budd Inlet, …) in quiet atlas-style lettering, more of them as you zoom in; the "Place names" button on the map hides them. The same names are search results that open the map at that place.

#### Place names

The names are in `public/data/places.json`, built by `pnpm run places:build` from the hand-kept list in `scripts/places/curation.ts` (which features, how prominent, where the label sits). The build takes spellings and starting points from two gazetteers, moves each label to the middle of its water and fails if one would sit on land, judged by the basemap's coastline. Downloads are cached in `.cache/places` (not committed).

Sources: U.S. Geological Survey, Geographic Names Information System (public domain); Natural Resources Canada, Canadian Geographical Names Database. Contains information licensed under the [Open Government Licence – Canada](https://open.canada.ca/en/open-government-licence-canada). The informal basin names (Main Basin, Whidbey Basin, South Sound) and the undersea canyons and banks were added by hand. Indigenous place names are not included yet; that needs consultation first.

#### Water regions

`public/data/water-regions.bin` says which named water a point is in: `regionAt()` in `lib/places/regions.ts` returns for example Elliott Bay, part of Main Basin. It is a grid of cells about 100 m wide, each in at most one region, built by `pnpm run regions:build` from OpenStreetMap's bay and strait outlines; the basins of Puget Sound are grouped by hand in `scripts/places/build-regions.ts`. The map of the basins on "Changes in Puget Sound Waters" (`BasinsFigure`) names the water under the pointer from it; its outlines are drawn by hand in `components/map/basins.ts` and tested against it.

The file is derived from OpenStreetMap: © OpenStreetMap contributors, available under the [Open Database License](https://opendatacommons.org/licenses/odbl/).

### Content Management

- MDX support (Markdown with React components)
- Reusable custom components
- Mermaid.js for diagrams and flowcharts
- Tables and LaTeX math support

### Navigation & Structure

- Multi-level navigation
- Auto-generated table of contents
- Content pagination

### Development Experience

- Syntax highlighting with theme support
- Enhanced code blocks with titles and line highlighting
- Built-in light/dark mode with auto-detection
- SEO-ready with dynamic meta tags

### Search

Search (`/` or `Ctrl/Cmd+K`) covers every page: the MDX articles by section, the
interactive tools, the home page and the validation stations. It runs in the
browser, in a Web Worker, with [Orama](https://github.com/oramasearch/orama): no
server and no hosted service. It matches from the first letter typed, tolerates
typos, and knows the abbreviations in `settings/search-synonyms.ts`.

- The index is `public/search/index.json`. It is not committed: it is built by
  `scripts/search/build-index.ts` whenever `next dev` or `next build` starts (see
  `next.config.mjs`), or by hand with `pnpm run search:index`.
- An MDX file is indexed as soon as it exists; its frontmatter needs a `title` and
  a `description`. A React page needs a `search-meta.ts` beside its `page.tsx`,
  which also gives the page its tab title. The build stops, naming the file, when
  either is missing.
- Nothing but the search button is loaded until search is opened.
- `pnpm run search:eval` scores search against the queries in
  `scripts/search/eval-set.ts` (top-1 and top-5), and fails below the targets.

#### Meaning-based ("smart") search

Search also ranks by meaning, so "crabs suffocating" finds the pages about low
oxygen. A small sentence-embedding model does this, in the visitor's browser: the
query never leaves the device.

- The model is set in `settings/search-model.ts`
  (`Snowflake/snowflake-arctic-embed-xs`, 8-bit, 23 MB, pinned to a revision).
- **Its files are not in git.** `pnpm run search:index` (so also `next dev` and
  `next build`) downloads them once from the Hugging Face Hub into
  `public/models/`, and copies the ONNX Runtime WebAssembly build (14 MB) there
  from `node_modules`. `public/models/` is git-ignored and is served by the site
  itself; visitors' browsers never contact a third party.
- The same step embeds every search record and writes `public/search/vectors.bin`
  and `meta.json`. Embeddings are cached in `.cache/search-embeddings.json`, so
  only changed text is embedded again.
- **Without the model the site still works**, with keyword and typo-tolerant
  search only. That is what happens when the download fails (a build with no
  network prints a warning and carries on), or when `SEARCH_SEMANTIC=0` is set.
- In the browser the model is loaded only after search is opened, inside the
  worker, and kept in the browser's cache. It is not downloaded on a data-saver
  connection or on a device reporting less than 4 GB of memory. Keyword results
  appear at once; the meaning-based order follows when the model is ready, without
  moving the result under the cursor.
- Model choice, on the 60 queries of the evaluation set (top-1 / top-5):

  | Search                              | All         | "Meaning" queries (20) |
  | ----------------------------------- | ----------- | ---------------------- |
  | Keyword and typo-tolerant, no model | 77% / 95%   | 45% / 85%              |
  | + `Xenova/all-MiniLM-L6-v2` (23 MB) | 85% / 98%   | 75% / 95%              |
  | + `Xenova/bge-small-en-v1.5` (34 MB) | 87% / 98%  | 70% / 95%              |
  | + `snowflake-arctic-embed-xs` (23 MB) | 87% / 100% | 75% / 100%            |

  `pnpm run search:eval --models` repeats the comparison (it downloads the other
  two). The weights (`textWeight`, `minSimilarity`) were tuned on this same set,
  so expect a little less on queries it does not contain.

### Planned work

Requirements and design notes for upcoming features are in [`.kiro/specs/`](.kiro/specs/README.md):

- **Map UI fixes**: theme-switch glitch on the map, control colours, fullscreen scales, cursor, a visible reticule on the pathways pages
- **Map layers**: land always drawn above ocean data, sharp detail at maximum zoom without terrain spikes, and subtle bathymetry under semi-transparent water
- **Visualizations**: an interactive forecast explorer to replace the embedded forecast movies, animated currents, water-column cross-sections, a hypoxia tracker and bloom timing
- **Site search**: typo-tolerant and meaning-based search across every page, running in the browser
- **Design system**: one component approach (shadcn/ui on Radix primitives) and a visual refresh


---

## Usage

oceanography-website-demo is designed to support:

- Learning about computer-generated oceanography ocean models at University of Washington.
- Viewing the oceanographic characteristics of the Puget Sound and Salish Sea. 
- Maintaining a scientific knowledge base.

---



## Contributing

We welcome contributions to improve this project.

Project conventions (stack, component and styling patterns, map layers, data fetching, testing) are documented in [`.kiro/steering/`](.kiro/steering/), with an index for coding agents in [`AGENTS.md`](AGENTS.md).

1. Fork the repository
2. Create a feature branch
3. Commit your changes
4. Open a pull request

---

## License

This project is licensed under the MIT License. See the [LICENSE](./LICENSE) file for details.

---

## AI tokens

`pnpm run tokens` counts the tokens that Claude Code used for each pull request,
from its logs in `~/.claude/projects`. With `--publish` it also writes them in a
comment on each pull request (one, which later runs update) and updates the badge
above. It has to run on the computer where the work was done, with `gh` signed in.

Claude Code runs it by itself, in the background, after each `git push` and
`gh pr create` (the hook in `.claude/settings.json`, which needs `jq` and `flock`).

- A reply counts for the pull request of the branch it was written on. Work often
  starts before that branch is made: what was done on `main`, or on a branch that
  was merged by then, counts for the next pull request of the same session. If
  there is none, what was done on `main` is only in the total.
- The logs are deleted after about a month, so the counts are kept by day in
  `ledger.json` on the branch `ai-tokens`. Only counts are kept, no text.
- It measures use, not effort. Nearly all tokens are the same conversation read
  again from the cache, so the badge has those that the model wrote.
