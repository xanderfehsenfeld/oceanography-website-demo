import { execFileSync } from "node:child_process"
import { createRequire } from "node:module"

import {
  PHASE_DEVELOPMENT_SERVER,
  PHASE_PRODUCTION_BUILD,
} from "next/constants.js"

/**
 * Builds the search index (public/search/, git-ignored) when a build or the
 * dev server starts. It is done here, not in a `prebuild` script, so it
 * also happens when a host or a person runs `next build` or `next dev`
 * directly. A page without a title or description stops the build.
 */
function buildSearchIndex() {
  // Next loads this file in more than one process; the first one does it
  if (process.env.SEARCH_INDEX_BUILT) return
  process.env.SEARCH_INDEX_BUILT = "1"

  const tsx = createRequire(import.meta.url).resolve("tsx/cli")
  try {
    execFileSync(process.execPath, [tsx, "scripts/search/build-index.ts"], {
      stdio: "inherit",
    })
  } catch {
    // The script has already printed what is wrong
    throw new Error("The search index could not be built (see above).")
  }
}

/**
 * The data service in backend/. Defaults to the deployed one; set BACKEND_URL
 * (e.g. in .env.local) to http://localhost:8080 to use a local one. See
 * "Developing the website and backend together" in README.md.
 */
const BACKEND_URL = (
  process.env.BACKEND_URL ||
  "https://oceanography-gis-913205417955.us-west1.run.app"
).replace(/\/+$/, "")

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Memoizes callbacks and JSX. Derived data still needs useMemo: see
  // .kiro/steering/typescript-and-component-patterns.md
  reactCompiler: true,

  // The four pages of drifters are one page now (issue #261): old links
  // and bookmarks open it on the same area and view
  async redirects() {
    const to = (page, query) => ({
      source: `/interactive/drifters/${page}`,
      destination: `/interactive/drifters${query}`,
      permanent: true,
    })
    return [
      to("pugetsound", ""),
      to("pugetsoundpathways", "?view=spot"),
      to("willapaandgrays", "?area=willapa"),
      to("custom", "?area=custom"),
    ]
  },

  async rewrites() {
    return [
      {
        source: "/api/liveocean-web/:file",
        destination: "https://s3.kopah.uw.edu/liveocean-web/:file",
        basePath: false,
      },

      {
        // LiveOcean cas7_t0_x4b hindcast extractions (NetCDF4). The surface
        // explorer reads single days out of these with HTTP range requests;
        // the bucket has no CORS headers, so the browser goes through here.
        source: "/api/cas7/:path*",
        destination: "https://s3.kopah.uw.edu/cas7-t0-x4b/:path*",
        basePath: false,
      },

      {
        source: "/api/forecast/drifters/:file",
        destination: `${BACKEND_URL}/api/forecast/drifters/:file`,
        basePath: false,
      },

      {
        // The assistant's questions (backend/world/ask/)
        source: "/api/ask",
        destination: `${BACKEND_URL}/api/ask`,
        basePath: false,
      },
      {
        source: "/api/ask/plumes",
        destination: `${BACKEND_URL}/api/ask/plumes`,
        basePath: false,
      },
    ]
  },
}

export default function config(phase) {
  if (phase === PHASE_DEVELOPMENT_SERVER || phase === PHASE_PRODUCTION_BUILD) {
    buildSearchIndex()
  }
  if (phase === PHASE_PRODUCTION_BUILD) {
    return {
      ...nextConfig,
      // Past Netlify: see app/interactive/ask/askApi.ts
      env: { NEXT_PUBLIC_ANSWERS_URL: `${BACKEND_URL}/api/ask` },
    }
  }
  return nextConfig
}
