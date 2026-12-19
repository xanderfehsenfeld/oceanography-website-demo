# oceanography-website-demo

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

### Ocean data for the explorer pages

The Marine Heatwaves and Daily Ocean Surface Explorer pages
(`/interactive/ocean/…`) read files that the pipeline in `backend/oceanpipe/`
writes to `public/data/ocean/`. They are git-ignored (57 MB), so generate them
once (needs [uv](https://docs.astral.sh/uv/)):

```bash
pnpm run ocean:data         # ~17 min in total; each step can be re-run
```

or run the steps one at a time, as described in
[backend/oceanpipe/README.md](backend/oceanpipe/README.md). Without the files
the pages load but show no map or charts. The daily maps themselves are read
straight from the model output on `s3.kopah.uw.edu`, through the `/api/cas7/`
proxy.

### Environment variables

| Variable | Default | What it does |
|---|---|---|
| `BACKEND_URL` | the deployed Cloud Run service | Backend that `/api/forecast/drifters/…` is proxied to |
| `NEXT_PUBLIC_OCEAN_DATA_BASE` | `/data/ocean` | Where the ocean pipeline's output is served from, e.g. a bucket |
| `NEXT_PUBLIC_TERRAIN_TILES_URL` | self-hosted bare-earth tiles | Elevation tiles for the maps (`aws` for the AWS Terrain Tiles) |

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
* **deck.gl** for the maps and **d3.js** for the charts.
* **remark-mdx** for handling markdown pages.

---

## Features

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

### Search & Future Enhancements

- Fuzzy search with term highlighting



---

## Usage

oceanography-website-demo is designed to support:

- Learning about computer-generated oceanography ocean models at University of Washington.
- Viewing the oceanographic characteristics of the Puget Sound and Salish Sea. 
- Maintaining a scientific knowledge base.

---



## Contributing

We welcome contributions to improve this project. 

1. Fork the repository
2. Create a feature branch
3. Commit your changes
4. Open a pull request

---

## License

This project is licensed under the MIT License. See the [LICENSE](./LICENSE) file for details.

---
