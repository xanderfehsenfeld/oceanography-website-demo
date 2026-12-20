# Design system: requirements

Two parts: (A) consolidate the component code onto one approach so there is less of
it, and (B) a visual refresh suited to a map-first ocean science site.

## Decision: not Material UI

The question was whether Material UI would be a better fit. The test was: would it
make the code simpler, and is it more appropriate for this kind of site? It fails
both.

| | Material UI | shadcn/ui on Radix primitives (current direction) |
| --- | --- | --- |
| Styling | Its own engine (Emotion, or Pigment CSS) and theme object. Tailwind v4 and the oklch tokens in `styles/globals.css` would have to be bridged or dropped; in practice both systems end up in the codebase. | Plain Tailwind classes on the tokens already defined. One styling system. |
| Code size in the repo | Every file in `components/ui/` and every Tailwind-styled page is rewritten against MUI's API. That is a migration, not a simplification. | The problems found are small and local (listed in part A). Fixing them removes code. |
| Bundle | Adds a runtime styling library and a large component set to pages that are already heavy with deck.gl. | Components are source files; only what is used ships. |
| Look | Material Design is recognisable and opinionated (elevation, ripples, dense form controls). It suits admin tools and forms. Overriding it to look like a quiet scientific publication is constant work. | Unstyled behaviour plus our own look; map overlays can be as light as needed. |
| What MUI would add | Data grid, date pickers, complex forms. The site has none of these and none are planned. | The site's actual needs are sliders, toggles, tooltips, dialogs, tabs, legends and charts over maps. |
| Server components | Works, with client-boundary and style-injection setup. | No setup; already working. |

Where the complexity actually is: three overlapping libraries (Radix Themes, Radix
primitives, shadcn-style files) and hand-rolled copies of things they already
provide. The fix is to finish the move to one of them, not to add a fourth.

Revisit only if the site grows data-entry or table-heavy admin features.

## Part A: consolidation

**Story.** As a developer or coding agent, I want one obvious component for each UI
need, so new pages are short and consistent.

Current state (from a survey of main):

- `@radix-ui/themes` is used in 9 source files for `Theme`, `Skeleton`, `Slider`,
  `SegmentedControl` and `Link`, and its full stylesheet is imported globally in
  `styles/globals.css`. Its appearance is not synced with `next-themes`.
- `components/ui/tooltip.tsx` is a hand copy of Radix Themes tooltip markup,
  including a hard-coded element id and a stray screen-reader string
  ("Add to library").
- Two slider implementations: `components/map/time-controls.tsx` (Radix Themes
  slider restyled through `.rt-Slider*` overrides in `time-controls.css`) and
  `DriftRangeSlider` in `app/interactive/drifters/_pathways/DrifterPathways.tsx`,
  which patches ARIA attributes through the DOM on every render.
- `DriftersPugetSound.tsx`, `DriftersWillapaAndGrays.tsx` and `DriftersCustom.tsx`
  are near-identical (same function name in all three, unused imports).
- Unused: `components/ui/accordion.tsx`, `dropdown-menu.tsx`, `table.tsx`.
- Map buttons (fullscreen, 2D/3D, theme) are written inline in
  `components/map/deck/deck-map.tsx`; the theme button duplicates
  `components/theme-toggle.tsx`.
- `isRoute` is defined four times.
- Icons come from five `react-icons` families (lu, rx, fa, fi, bs).
- `components.json` points at `app/globals.css`, which does not exist, so the shadcn
  CLI cannot add components.
- The Observation Viewer imports `Separator` from `@radix-ui/react-dropdown-menu`.
- Theme is read as `theme` in some places and `resolvedTheme` in others; the
  inverted-theme wrapper `theme === "dark" ? "" : "dark"` appears twice.

Acceptance criteria:

1. `@radix-ui/themes` is removed from `package.json` and its stylesheet from
   `styles/globals.css`. No visual regression on the pages that used it.
2. One `Slider` in `components/ui/` handles single and range values, is keyboard and
   screen-reader correct without DOM patching, and is styled only with Tailwind
   classes. `time-controls.css` is deleted.
3. One `Tooltip` built on `@radix-ui/react-tooltip`. No hard-coded ids or stray
   hidden text.
4. `Skeleton`, `ToggleGroup` (replacing `SegmentedControl`) exist in
   `components/ui/` as standard shadcn components.
5. The three drifter feature components are one component taking a config object
   (dataset file names, initial view, speed multiplier, `showAllLines`); each page
   file is a config plus its text.
6. Map buttons are one `MapControlButton` component and one `MapControls` group used
   by `DeckMap`; the theme toggle is shared with the navbar's.
7. Unused components are deleted. `isRoute` exists once.
8. One icon family (Lucide, via `lucide-react`, the shadcn default) for all UI icons.
9. `components.json` is correct, and `pnpm dlx shadcn@latest add <component>` works.
10. Theme is always read through one hook that returns `isDark` from `resolvedTheme`.
    Panels that sit on the map get their colours from map-surface tokens (part B),
    not from an inverted-theme wrapper.
11. Net result: fewer lines and fewer dependencies than before, measured and
    recorded in the PR (`git diff --shortstat`, `package.json` dependency count).
12. Every component in `components/ui/` and `components/map/` that has visual states
    has a Storybook story.
13. Existing unit tests pass; no behaviour changes on the drifter pages.

### Status of part A (branch `refactor/design-system`)

Done on a branch stacked on the map PRs (#111, #116, #117, #119). "Open" items
are follow-ups, not regressions.

| # | Criterion | State |
| --- | --- | --- |
| 1 | Remove `@radix-ui/themes` | **Partly.** Nothing on the branch imports a Themes component. The package, its stylesheet and the root `<Theme>` wrapper remain, for two reasons: the open ocean-explorer PRs (#110, #112, #113, #118) use its `SegmentedControl`, `Select` and `Skeleton` in `HypoxiaExplorer`, `SectionsExplorer`, `CurrentsExplorer` and `BloomExplorer`; and the wrapper sets the site's base font and text colour, so removing it changes every page. Follow-up below. |
| 2 | One `Slider` | Done: `components/ui/slider.tsx`; `time-controls.css` deleted. |
| 3 | One `Tooltip` on `@radix-ui/react-tooltip` | **Not done, on purpose.** The map PRs had already replaced the copied markup. What is left is a tooltip anchored to a point on the canvas, which Radix's tooltip (it needs a trigger element) does not fit; it was simplified instead (no state or measuring). There is no hover tooltip on a DOM element anywhere yet; add `ui/tooltip`'s Radix counterpart when one is needed. |
| 4 | `Skeleton`, `ToggleGroup` | Done, plus `ui/select`. `Skeleton` keeps the wrap-and-`loading` form the pages use; `ToggleGroup` is single-choice only, which is every use. |
| 5 | One drifter component | Done: `drifters/_tracks/DrifterTracks.tsx`, with the same props as `DrifterPathways`. |
| 6 | `MapControlButton`, `MapControls` | Done more simply: a `MapButton` inside `deck-map.tsx`, and the navbar's `ModeToggle` reused on the map. A separate `MapControls` component would only move the JSX. |
| 7 | Unused components deleted; one `isRoute` | Components: done (accordion, dropdown-menu, table, input, the MDX `Slider`). `isRoute`: open. |
| 8 | One icon family | **Open.** All icons already come from one package (`react-icons`); most are its Lucide set. The ocean-explorer PRs add more `react-icons/fa` play/pause icons, and swapping the solid `fa` glyphs for Lucide's outlines is a visible change, so this waits for those PRs and the visual refresh. |
| 9 | `components.json` | Done. `style` stays `default`: with `new-york` the current CLI writes imports this repo does not use (`radix-ui`, `cn`). |
| 10 | One theme hook; map-surface tokens instead of an inverted wrapper | Wrapper: done (`MapPanel` is a plain div; the tokens do the inversion). `resolvedTheme` is read everywhere on the branch; a `useIsDark` hook was not added (there are four one-line reads). The ocean-explorer PRs still wrap their controls in a `dark` class. |
| 11 | Fewer lines and dependencies | See the PR description. |
| 12 | Stories | Open. |
| 13 | Tests pass, no behaviour change | Done (25 files, 252 tests). |

Follow-up to finish criterion 1, once the ocean-explorer PRs and this branch
are both merged:

1. In the four ocean explorers, replace `SegmentedControl` / `Select` /
   `Skeleton` with `ui/toggle-group` / `ui/select` / `ui/skeleton` (as done in
   `HeatwaveExplorer` and `SurfaceExplorer`), and their `dark`-class wrapper
   with `MapPanel`.
2. Remove `<Theme>` from `providers/theme`, the `@import` of the Themes
   stylesheet and the two `.rt-SegmentedControlRoot` rules from
   `styles/globals.css`, and the package. Move what the wrapper provided (base
   font family, text colour, line height) to `body`, and compare screenshots of
   every route: this is the step that can shift text site-wide.

## Part B: visual refresh

**Story.** As a visitor, I want the site to feel like a modern, credible ocean
science site where the maps are the main event and the controls stay out of the way.

Design principles:

- **Map first.** On tool pages the map takes most of the screen. Controls are
  compact overlays or a side panel, not a column of page furniture.
- **Quiet chrome, vivid data.** Neutral interface colours with one accent; strong
  colour is reserved for data. An ocean palette (deep blue-greens, sand neutrals),
  not generic grey.
- **Editorial for reading.** Articles read like a science publication: a readable
  measure, a clear type scale, figures with captions.
- **One system.** The same slider, legend, chart style and panel on every tool page.
- **Fast feeling.** Motion is short and purposeful; nothing animates slowly.

Acceptance criteria:

1. **Tokens.** Colour, type, spacing, radius, shadow and motion tokens are defined in
   `styles/globals.css` (`:root`, `.dark`, `@theme inline`) and nothing else
   hard-codes these values. Token groups: surface, text, accent, border, data
   (sequential, diverging and categorical ramps shared with `lib/ocean/colormap`),
   and map-surface (panels over the map).
2. **Type.** A two-family system: a text face for interface and body, and a display
   or serif face for headings and map place labels; tabular numerals for readouts and
   axes. A defined scale (about six sizes) used everywhere.
3. **Contrast.** Text meets WCAG AA in both themes, including text on map panels over
   both light and dark basemaps.
4. **Map-page layout** (`MapPage`): one layout component used by every interactive
   tool, with these regions:
   - map (fills available height, never under 60% of the viewport on desktop);
   - time controls docked to the map's bottom edge;
   - legend on the map;
   - a side panel (desktop) / bottom sheet (phone) holding the linked chart, site or
     pin list, and the explanation text;
   - the panel can be collapsed to give the map the full width.
5. **Phone layout.** Map on top at about 55% height, sheet below that can be dragged
   to full height; controls reachable with a thumb; no horizontal scroll at 360 px.
6. **Map overlays.** Time controls, legend, tooltip, readout and buttons share one
   panel style (translucent surface with blur, hairline border, same radius), legible
   over any field colour.
7. **Charts.** One chart style: axes, grid, cursor, tooltip, series colours from the
   data tokens; matches between `TimeSeriesChart` and any new chart.
8. **Home page.** Leads with a live visual (today's forecast or drifters) and three
   or four clear entry points (Explore the forecast, Drifters, Learn the science, Get
   the data) in place of long link lists; all current links remain reachable; the
   Stations tool is listed (it is missing today).
9. **Articles.** Measure of about 70 characters, figures and embedded tools may break
   out wider, consistent callouts, visible "last edited".
10. **Navigation.** Tools are reachable in one click from any page; the search
    trigger is prominent (see `site-search`).
11. **Motion.** Transitions are 150–250 ms; `prefers-reduced-motion` removes
    non-essential motion.
12. **Template leftovers removed.** `settings` no longer carries the starter values
    (site URL `rubix-documents.vercel.app`, placeholder GTM id with tracking marked
    connected, misspelt keyword "Iceanography").
13. **Sign-off.** One prototype page (the Puget Sound drifter page) and the home page
    are built in the new style and agreed before the rest are converted.

## Out of scope

- Logo or brand identity work.
- Rewriting the Observation Viewer's legacy d3 code (`obs.js`); it gets the new page
  frame only.
- Translations.

## Open questions

1. Visual direction: is there an existing UW / School of Oceanography / LiveOcean
   identity (colours, fonts, logo use) the site should follow?
2. Is a serif for headings and place labels welcome, or should the site stay
   all-sans?
3. Home page hero: live forecast map (depends on the forecast explorer) or drifters
   (available now)? This spec assumes drifters first.
4. Is Google Tag Manager meant to be on? If not, remove it; if so, supply the id.
