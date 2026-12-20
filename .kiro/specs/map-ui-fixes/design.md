# Map UI fixes: design

Status of the analysis: items 2, 3 and 4 are explained by reading the code. Item 1
(theme switch) has **not been reproduced or diagnosed**; this document lists what to
check, in order. The app was not run for this spec.

## 1. Theme switch leaves old-theme pieces

### Reproduce first

1. `pnpm install` (the local `node_modules` predates the deck.gl migration), then
   `pnpm run dev`.
2. Open `/interactive/drifters/pugetsound` with the site in dark mode. Pan and zoom
   so several zoom levels of tiles are loaded.
3. Switch to light with the navbar toggle. Note which pieces stay dark: terrain mesh,
   draped land/water, background gradient, or HTML controls. Repeat in 2D, in
   fullscreen with the in-map toggle, and starting from light.
4. Record a screenshot of each failure in the PR. The fix depends on which layer the
   stale pieces belong to.

### How theme reaches the map today

- `DeckMap` reads `resolvedTheme` and derives `isDark`.
- Terrain: `new TerrainLayer({ id: "terrain", color: basemapColors(isDark).background, … })`
  in a `useMemo` on `isDark`. deck.gl's `TerrainLayer` re-renders its tile sublayers
  through `updateTriggers.renderSubLayers: [color, …]`.
- Basemap: two draped `MVTLayer`s (`basemap.ts`) with `getFillColor` /
  `getLineColor` and `updateTriggers` on `isDark`.
- Draping: `_TerrainExtension` renders the draped layers into a cached texture per
  terrain tile (a "terrain cover"). A cover is re-rendered only when one of its
  draped layers reports `onNeedsRedraw`, when the set of layers changes, or when its
  bounds change.
- Lighting: `effects={[isDark ? LIGHTING.dark : LIGHTING.light]}`.
- Background gradient: Tailwind classes switched on `isDark`.

### Suspects, most likely first

1. **Stale terrain covers.** The patchwork description (some tiles dark, some light)
   matches cached per-tile cover textures that were not re-rendered. A cover is
   marked dirty when a draped layer calls `onNeedsRedraw`; draped MVT sublayers for
   tiles that are cached but not currently visible, or whose colour attribute update
   lands in a later frame, may never dirty the covers that hold their old pixels.
   Check: after the switch, does a small pan or zoom fix some tiles (covers
   re-rendered because bounds changed) while others stay dark?
2. **Cached tile sublayers.** `TileLayer` keeps rendered sublayers per tile.
   Colour changes arrive through `updateTriggers`; if a trigger is missing for a
   prop that changes with the theme (for example `getLineWidth`, or colours passed as
   plain props rather than accessors), cached tiles keep old values. Check each
   theme-dependent prop in `basemap.ts` and the terrain layer has a matching trigger.
3. **Terrain mesh colour.** If the stale pieces are whole terrain tiles in the old
   land colour (not draped detail), the `color` → `renderSubLayers` trigger is not
   reaching cached tiles, or the custom `fetch`/mesh path in `terrain.ts` bakes the
   colour into the mesh.
4. **HTML, not WebGL.** If the dark pieces are controls, this is item 2: the forced
   `dark` wrapper, `theme` vs `resolvedTheme`, and Radix Themes components
   (`rt-*` classes in the slider, segmented control and tooltip) whose appearance is
   not tied to `next-themes`.

### Fix options

| Option | When to use |
| --- | --- |
| **A. Theme in the layer ids** (`id: \`basemap-water-${isDark ? "dark" : "light"}\``, same for land and terrain) | Smallest change that is certain to work: deck.gl treats them as new layers and rebuilds sublayers and covers. Cost: tiles re-fetch from the browser HTTP cache and re-parse, so there is a brief blank. Acceptable for a rare action. Must confirm old layers' GPU resources are released (criterion 1.4). |
| B. Keep layers, force covers dirty | If suspect 1 is confirmed and A's flash is unwanted: change a draped-layer prop that alters the cover's layer list, or bump a key that makes the extension rebuild covers. Relies on experimental `_TerrainExtension` internals. |
| C. Theme-independent tiles, colour in the shader | Draw the draped basemap in neutral class colours and map them to the theme in a shader or post-process uniform. Instant and flash-free, but the most work. Only worth it if theme switching should animate. |

Recommend A unless the investigation shows a one-line missing trigger.

Whichever option: keep `viewState`, playback and selection in React state above the
layers so they survive (criterion 1.5); they already do.

### Regression test

- Unit: a test that renders `DeckMap`'s layer list for `isDark` true and false and
  asserts every theme-dependent layer either has a different id or has an
  `updateTriggers` entry for each theme-dependent accessor. This guards suspects 2
  and 3 cheaply.
- Visual: a Playwright script (main has no e2e suite yet; keep it as a script or add
  the suite) that loads the page in dark, waits for tiles, switches to light,
  screenshots, and compares the map region's mean luminance and a few sampled pixels
  (open water, land) with a fresh light-mode load. Assert on colours, not on timing.

## 2. One surface style for map controls

Do the minimum now; the `design-system` spec later replaces it with the map-surface
tokens (B1) and `MapPanel` (B3), which this anticipates.

- Add tokens in `styles/globals.css`:
  `--map-panel`, `--map-panel-foreground`, `--map-panel-border`,
  `--map-panel-hover`, bridged in `@theme inline` as `bg-map-panel` etc. The values
  are **inverted relative to the page theme**: in `:root` (light map) a translucent
  near-black surface with light text; in `.dark` (dark map) a translucent near-white
  surface with dark text. This keeps the rule in one place.
- `components/ui/button.tsx`: add a `map` variant
  (`bg-map-panel text-map-panel-foreground border border-map-panel-border
  backdrop-blur hover:…`). `deck-map.tsx` uses it for the fullscreen, 2D/3D and theme
  buttons instead of `variant="default"`.
- Remove the `theme === "dark" ? "" : "dark"` wrapper from the feature components
  (`DriftersPugetSound.tsx`, `DriftersWillapaAndGrays.tsx`, `DriftersCustom.tsx`,
  `DrifterPathways.tsx`); the controls panel uses `bg-map-panel`. That wrapper is why
  the panel is dark in both themes today: an empty class inherits `dark` from
  `<html>`, and otherwise it adds `dark` itself.
- Content inside the panel that is styled with ordinary tokens (`text-foreground`,
  `border`, the heading in `.typography`) would now have the wrong contrast, because
  the panel is the opposite of the page. Give the panel a class that re-points the
  ordinary tokens to the inverted values for its subtree
  (`.map-surface { --background: var(--map-panel); --foreground: var(--map-panel-foreground); … }`),
  so children need no changes.
- `components/map/attribution.tsx`, `components/map/deck/map-text-box.tsx`, the
  drifter tooltip and the Stations popup use the same tokens.
- The Radix Themes slider and segmented control inside the panel take their colours
  from Radix's own appearance, which follows a `dark` / `light` class on an
  ancestor. Inside the inverted panel they need the opposite appearance: wrap the
  panel's contents in a nested Radix `<Theme appearance={isDark ? "light" : "dark"}>`
  until `design-system` A2 replaces those components with token-styled ones.
- Replace `useTheme().theme` with `resolvedTheme` in the feature components.

Keep the existing `Button variant="default"` look as the reference: it already
inverts (`bg-primary`), which is the behaviour wanted. The work is making the panel,
attribution, tooltip, text box and popups do the same through the shared tokens.

## 3. Fullscreen scales

Current geometry (`components/map/map-scale.tsx`): `BUTTON_MIDPOINT = 32`,
`CORNER_INSET = 80`, container `z-index: 500`, buttons 44 px at 10 px from the
edges, stacked with an 8 px gap.

Options:

| Option | Notes |
| --- | --- |
| **A. Shorter scales measured from the real controls (recommended if keeping them)** | `DeckMap` measures the top-left button group, the top-right group and the bottom controls block (refs + `ResizeObserver`) and passes insets to `FullscreenMapScale`: vertical scale runs from below the button group to above the bottom block; horizontal scale runs between the left and right groups. Both get at least 16 px clearance. Lower the z-index below the controls (`z-10`). Keep the back-calculation of domain values for the inset range, which already exists. |
| B. Move the scales to edges with no controls | Horizontal along the bottom is taken by controls; right edge is free for the vertical scale but breaks the convention of the non-fullscreen layout. |
| C. Remove fullscreen scales; add a pointer lat/lon readout | A small `MapPanel` chip showing the latitude and longitude under the pointer (and the map centre on touch). Simplest, no collisions, works in 3D too, where the scales are already hidden. Also add a distance scale bar (km / nautical miles), which stays meaningful at any zoom. |

**Decided: A.** Keep the scales, shortened. Details:

- `FullscreenMapScale` takes `insetStart` and `insetEnd` (px) in place of the fixed
  `CORNER_INSET`. `DeckMap` computes them from the measured control boxes plus 16 px:
  vertical scale from the bottom of the top-left button group to the top of the
  bottom block (attribution + controls); horizontal scale from the right of the
  top-left group to the left of the top-right group.
- Hide a scale when its free length is under 120 px, and reduce `ticks(4)` to
  `ticks(2)` under 240 px.
- Re-measure on resize, on fullscreen change and when the controls block changes
  height (it wraps on narrow widths).
- A pointer lat/lon readout and a distance bar remain a possible later addition, not
  part of this fix.
- Update the comments in `map-scale.tsx` that still describe Leaflet control padding.

Tick label legibility (criterion 3.3): `paint-order: stroke` with a stroke in
the map-panel colour on the SVG text, and axis colours from the tokens.

## 4. Cursor

All in `DeckMap` so pages cannot diverge:

- Replace the free-form `cursor?: string` prop with intent:

  ```ts
  /** What the pointer is over, decided by the page from its own hover state. */
  hoverTarget?: "none" | "clickable"
  /** A placement tool is active: resting cursor is a crosshair. */
  placing?: boolean
  ```

  `getCursor={({ isDragging }) => isDragging ? "grabbing" : hoverTarget === "clickable" ? "pointer" : placing ? "crosshair" : "grab"}`.
- `drifter-map.tsx`: `hoverTarget={hovered ? "clickable" : "none"}`; no `placing`
  (it passes `crosshair` as the resting cursor today).
- `StationsMap.tsx`: same.
- `pathways-map.tsx`: no `placing`; the reticule from section 5 replaces the
  crosshair. The `placing` prop can be left out entirely until a page needs it.
- Flicker (criterion 4.6): the drifter map sets `hovered` from picking on each hover
  event; during playback a drifter can move under a still pointer. deck.gl only
  fires `onHover` on pointer movement, so the state can go stale rather than flicker.
  Check both: re-pick at the last pointer position when the frame changes, at most a
  few times a second, so the cursor and tooltip stay truthful.
- Controls already stop pointer events reaching the map (`onPointerMove` stop in
  `time-controls.tsx`); confirm the cursor over the panel is not the map's.
- Note in the code: deck.gl's own `isHovering` is always true because the terrain is
  pickable (already documented on the `cursor` prop), so it cannot be used.

## 5. Pathways reticule

Reuse `components/map/deck/reticule.ts`; do not write a second reticule.

- `reticuleAt(viewport, x, y)` sizes the ring with `reticuleRadiusPx` from
  `components/map/map-utils.ts` (`RETICULE_SIZE_FRACTION = 0.2`,
  `RETICULE_MIN_RADIUS_PX = 50`). Add an optional radius argument,
  `reticuleAt(viewport, x, y, radiusPx?)`, so the pathways map can pass its own size.
- `pathways-map.tsx`:
  - replace `SEARCH_RADIUS_PX = 16` with a size function next to
    `reticuleRadiusPx`, for example
    `pathwaysRadiusPx = max(28, min(width, height) * 0.045)` (about 36 px on a
    800 px-tall map). One constant pair to tune.
  - `pickAt` builds its origin from `reticuleAt(…, pathwaysRadiusPx)` so the drawn
    ring and the search radius cannot differ (criterion 5.1). `origin.radiusMeters`
    already feeds `trailIndex` and the "within R mi" text.
  - add `...reticuleLayers(isInteracting ? null : reticule, isDark)` to its layer
    list (in `overlayLayers` once `map-layers` adds that slot), and clear the
    reticule on pointer leave, as `drifter-map.tsx` does.
  - keep `MOVE_THRESHOLD_PX` for restarting trails, but move the ring with the
    pointer on every hover so it does not lag.
- Check the trail cap (`MAX_TRAILS`): a larger radius selects more drifters; if the
  cap is hit more often, the page text should say "showing N of M".
- Tests: extend `app/interactive/drifters/_pathways/__tests__` for the radius
  function and for "origin radius equals reticule radius".

## Order

1. Reproduce and fix the theme switch (item 1).
2. Control surface tokens (item 2); it touches the same files.
3. Cursor and pathways reticule (items 4 and 5) together.
4. Shortened fullscreen scales (item 3).

## Verification

- `pnpm run lint`, `pnpm run test -- --run`.
- Manual matrix on `/interactive/drifters/pugetsound`,
  `/interactive/drifters/pugetsoundpathways`, `/interactive/stations`:
  light ↔ dark (both directions, navbar and in-map toggle, OS change under "system")
  × 2D / 3D × normal / fullscreen. For each: no old-theme pieces after panning to
  previously loaded areas; all controls share one surface and are the opposite of
  the map; no scale overlap at 768, 1280 and 1920 px widths; cursors as specified,
  including during playback.
- Pathways: select a pathway in Tacoma Narrows and in open water with mouse and with
  touch; the ring matches the reported radius; tilt the map and repeat.
- Contrast check of the three new tokens against both basemap palettes.
- GPU memory: ten theme switches with Chrome's task manager open; memory returns to
  near the starting value.
