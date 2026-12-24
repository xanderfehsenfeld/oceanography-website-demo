---
name: check-map
description: See a map or page of this site in a real browser. Use after changing anything under components/map, components/forecast-movie, lib/ocean or app/interactive, since the Vitest tests cannot render deck.gl (jsdom has no WebGL).
---

# Check a map in the browser

1. Use the dev server if one is running; do not stop or restart one you did
   not start:

   ```bash
   curl -s -m 20 -o /dev/null -w '%{http_code}\n' http://localhost:3000/
   ```

   If nothing answers, run `pnpm run dev` in the background.

2. Open the page. Routes are the `page.tsx` files under `app/interactive/`.
   `playwright-cli` is not installed globally; use the project's Playwright.
   `.playwright/cli.config.json` selects Playwright's own headless Chromium
   at 1440 x 900, on the GPU: without it the maps fall back to software
   rendering, which is slow enough to make screenshots time out. If one does,
   check the renderer with `eval` on
   `WEBGL_debug_renderer_info`; "SwiftShader" means no GPU. If Chromium is
   missing, run `npx playwright install chromium`.

   ```bash
   npx --no-install playwright cli -s=map open http://localhost:3000/interactive/ocean/surface
   ```

3. Give the tiles and data time to load (about 12 s on a first visit), then
   save a screenshot to the scratchpad directory and look at it with Read:

   ```bash
   npx --no-install playwright cli -s=map screenshot --filename=<scratchpad>/map.png
   npx --no-install playwright cli -s=map console error
   ```

   A map can fail without a console error, so always look at the picture: the
   field is drawn on water only, and labels, legend and time dock are there.

4. Check what the change touches: hover and click, playback, dark mode, and a
   phone size (`resize 390 844`). Maps that play change between screenshots.

5. Close it: `npx --no-install playwright cli -s=map close`

For build or runtime errors, also ask the `next-devtools` MCP server, which
reads them from the running dev server. For what is slow (a freeze, a long
task, frames dropped while playing), record a performance trace with the
`chrome-devtools` MCP server (`scripts/mcp/chrome-devtools.sh`): it has its
own headless Chromium on the GPU, or a browser already open with
`--remote-debugging-port` if `CHROME_DEVTOOLS_URL` names it. For a library's
current documentation (deck.gl, luma.gl, Next.js, Django), ask the
`context7` MCP server rather than going from memory. For other browser commands, see the
`playwright-cli` skill.
