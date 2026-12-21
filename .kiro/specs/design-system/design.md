# Design system: design

## Part A: consolidation

Small, independent changes. Each can be its own PR; order matters only where noted.

> Status: A1–A5 are built on `refactor/design-system`, with the differences
> recorded in the status table in `requirements.md` (no Radix tooltip; the
> Themes package itself stays until the ocean-explorer PRs are converted;
> `MapButton` instead of `MapControls`; no `useIsDark` hook). A6 is done only
> for the unused components and the Observation Viewer's separator. A7 is open.

### A1. Make the shadcn CLI work

- `components.json`: `"css": "styles/globals.css"`; set `"iconLibrary": "lucide"`;
  check `style` / `baseColor` against the current shadcn schema for Tailwind v4.
- Add with the CLI, then adjust to the tokens: `slider`, `tooltip`, `skeleton`,
  `toggle-group`, `command` (for search). This adds `@radix-ui/react-slider`,
  `react-tooltip`, `react-toggle-group` (or the unified `radix-ui` package, whichever
  the CLI now emits; keep one style of import across `components/ui/`).

### A2. Replace Radix Themes

Files importing `@radix-ui/themes` today:

| File | Uses | Replace with |
| --- | --- | --- |
| `components/map/time-controls.tsx` | `Slider`, `SegmentedControl` | `ui/slider`, `ui/toggle-group` |
| `app/interactive/drifters/_pathways/DrifterPathways.tsx` | `Slider` (range), others | `ui/slider` with two thumbs; delete `DriftRangeSlider`'s DOM patching |
| `app/interactive/drifters/{pugetsound,willapaandgrays,custom}/*.tsx` | `Skeleton` | `ui/skeleton` (after A3 there is one file) |
| `components/map/client-map-view.tsx`, `components/loading-article.tsx` | `Skeleton` | `ui/skeleton` |
| `providers/theme/index.tsx` | `Theme` wrapper | remove wrapper |
| `stories/TimeControls.stories.tsx`, `stories/MapView.stories.tsx` | `Theme` decorators | remove |
| `styles/globals.css` | `@import` of the Themes stylesheet | remove |

Then remove `@radix-ui/themes` from `package.json`, delete
`components/map/time-controls.css`, and search for leftover `rt-` class names and
`--accent-*` / `--gray-*` Radix Themes variables in CSS.

Watch for: Radix Themes' stylesheet also sets base typography and resets. Removing
it can shift spacing and fonts in places that never imported a Themes component.
Take screenshots of every route in both themes before and after (see Verification).

`components/video.tsx` reuses `TimeControls`, so it is covered by the same change.

### A3. One drifter page component

`app/interactive/drifters/DrifterPage.tsx`:

```ts
interface DrifterPageConfig {
  data: { tracks: string; times: string }
  view: { lat: number; lng: number; zoom: number }
  speedMultiplier?: number      // Puget Sound passes 4 today
  showAllLines?: boolean
}
export default function DrifterPage({ config, children }: { config: DrifterPageConfig; children: ReactNode })
```

Each `page.tsx` passes its config and text. Fix on the way: the breadcrumb in
`drifters/custom/page.tsx` says `willapaandgrays`; remove unused `swr`,
`fetchPoints`, `preload` imports. Update `.kiro/steering/adding-new-features.md` §2
to show the config form.

### A4. Map controls

- `components/map/map-control-button.tsx` and `map-controls.tsx`; `deck-map.tsx`
  uses them for fullscreen, 2D/3D, theme and (from `map-layers`) the places toggle.
- The theme button reuses the logic in `components/theme-toggle.tsx`.
- `components/map/map-scale.tsx`: keep behaviour; update the comments that still
  describe Leaflet control padding.

### A5. Theme access

`lib/use-is-dark.ts`: `useIsDark()` from `next-themes` `resolvedTheme`. Replace
direct `theme` reads. The inverted wrapper (`theme === "dark" ? "" : "dark"`) around
map control panels is replaced by map-surface tokens in part B; until then keep the
wrapper but route it through the hook.

### A6. Remove and tidy

- Delete `components/ui/accordion.tsx`, `dropdown-menu.tsx`, `table.tsx` and their
  now-unused Radix packages (re-add with the CLI if needed later). Confirm with a
  repo-wide search first; MDX content can reference components by name.
- One `isRoute` exported from `lib/pageroutes.ts`; remove the copies in
  `lib/utils.ts`, `scripts/content.ts`, `components/sidebar/sublink.tsx`.
- `app/interactive/observationsviewer/page.tsx`: import `Separator` from
  `components/ui/separator`; use `components/ui/scroll-area` in
  `ObservationsViewer.tsx`.
- Icons: add `lucide-react`; replace the `react-icons` imports (17 files already use
  the Lucide set through `react-icons/lu`, so most are a rename); remove
  `react-icons`.
- Dependencies listed but unused (`@types/react-simple-maps`, `lib`,
  `tailwindcss-animate` alongside `tw-animate-css`): remove after confirming with
  `pnpm why` and a search.
- Unreferenced files under `public/`: the eleven local `P1_*`/`Phab_*` videos and
  `public/data/alidade_smooth*.json` appear unused. Confirm, then remove in a
  separate change (it alters the deploy size, so keep it reviewable).
- `README.md` still says "d3.js and leaflet.js".

### A7. Stories

Stories for `Slider` (single, range, disabled), `Tooltip`, `ToggleGroup`,
`MapControls`, `TimeControls` (update existing), `DrifterPage` with sample data
(update `MapView.stories.tsx`).

## Part B: visual refresh

### B1. Tokens

Extend the existing shadcn-style token set in `styles/globals.css`; do not replace
the mechanism.

- **Palette.** Neutrals with a slight cool or sand tint instead of pure zinc; one
  accent in the blue-green range; keep oklch. Define light and dark values together
  and check contrast with a script (a small Node script over the token pairs is
  enough).
- **Map-surface tokens**: `--map-panel`, `--map-panel-foreground`,
  `--map-panel-border`, with alpha, used with `backdrop-blur`. These replace the
  inverted-theme wrapper.
- **Data tokens**: sequential, diverging and categorical ramps as CSS variables and
  as arrays in one TS module, so `ColorLegend`, charts and GPU ramps share them.
  Coordinate with `lib/ocean/colormap` from PR #102; that module should become the
  single source and export to CSS, or read from it. The existing `--chart-1..5`
  tokens become the categorical set.
- **Basemap palettes** (`components/map/deck/basemap.ts`) are tuned alongside so
  land, water and panels sit together in both themes.
- **Type.** `next/font` for two families. Starting suggestion to react to: Inter
  (already loaded) for interface and body, and a serif such as Source Serif 4 or
  Fraunces for headings and place labels; `font-variant-numeric: tabular-nums` on
  readouts. Scale tokens `--text-xs … --text-3xl` through `@theme`.
- **Radius, shadow, motion**: three radii, two shadows, two durations and one easing
  curve as tokens.

### B2. Map page layout

`components/map/map-page.tsx`:

```tsx
<MapPage
  map={<DeckMap … />}
  controls={<TimeControls … />}     // docked bottom of map
  legend={<ColorLegend … />}        // on map, bottom-left above controls
  panel={<>chart, pins/sites, text</>}
  title="Drifters: Puget Sound"
/>
```

- Desktop: CSS grid, map `minmax(0, 1fr)` and panel 360–420 px, panel collapsible;
  map height `calc(100dvh - header)`.
- Phone: map about 55 dvh; the panel is a bottom sheet (`components/ui/sheet.tsx`
  with snap points, or `vaul` if drag behaviour is needed).
- Today `DeckMap` takes `controls` and docks them itself; keep that prop and have
  `MapPage` pass through, so the fullscreen mode keeps its controls.
- Existing pages move onto it in this order: Puget Sound drifters (prototype),
  remaining drifter and pathways pages, Stations, Observation Viewer (frame only),
  then PR #102's pages and the new visualizations.

### B3. Shared overlay panel

`components/map/map-panel.tsx`: the one translucent panel style for time controls,
legend, tooltip, readouts, `map-text-box.tsx` and the stations popup.

### B4. Charts

A small theme object (`components/charts/theme.ts`) read from the tokens: axis and
grid colours, font, cursor, tooltip. Applied to PR #102's `TimeSeriesChart` once it
lands, and to `section-plot` and others from the `visualizations` spec. No chart
library is added by this spec; if the hand-built d3 charts grow, evaluate Observable
Plot or visx then.

### B5. Home page

`app/page.tsx` (284 lines of hand-kept links today):

- Hero: a live, non-interactive-by-default drifter map (click to open the tool),
  with the forecast time. Swap to the forecast explorer when it exists.
- Entry cards generated from `settings/documents.ts` groups instead of a second
  hand-kept list, so the home page cannot drift from the navigation (this also fixes
  the missing Stations link).
- Short "what is LiveOcean" paragraph and links to Data Access and About.

### B6. Articles and navigation

- Typography plugin settings in `styles/globals.css` updated to the new scale and
  measure; a `wide` wrapper for figures and embedded tools in MDX.
- Navbar: tools menu and the search trigger; sidebar unchanged in structure.

### B7. Settings cleanup

Fix the starter-template values in `settings/` (site URL, GTM id and
`gtmconnected`, the "Iceanography" keyword), per the answer to open question 4.

## Process for the refresh

1. Token proposal and two prototype pages (Puget Sound drifters, home) on a branch,
   with light/dark and desktop/phone screenshots, for sign-off (requirement B.13).
2. Adjust; then convert the remaining pages in the order in B2.
3. Update `.kiro/steering/styling-patterns.md` with the final tokens and the
   `MapPage` / `MapPanel` conventions.

## Risks

- **Removing the Radix Themes stylesheet** changes global base styles; rely on the
  before/after screenshots.
- **Taste.** The refresh is subjective; the sign-off step exists to avoid converting
  every page twice.
- **Overlap with PR #102**, which adds its own panels, legend and chart: agree with
  that work that it adopts `MapPage`, `MapPanel` and the data tokens once they
  exist, rather than both sides restyling.
- **Bottom sheet over a WebGL map on phones**: touch gestures can conflict with map
  panning; test early on a real device.

## Verification

- Part A: `pnpm run lint`, `pnpm run test -- --run`, `pnpm run build`; Storybook
  builds. Screenshot every route in `PageRoutes` in both themes at 1440 px and
  390 px before and after each step and compare (a short Playwright script kept out
  of the test suite is enough). Record `git diff --shortstat` and the dependency
  count.
- Keyboard and screen-reader pass on the slider, toggle group and tooltip.
- Part B: contrast script passes for every token pair; axe (Storybook a11y addon or
  browser extension) shows no serious issues on the two prototype pages; phone test
  on a real device for the bottom sheet; Lighthouse performance on the home page not
  worse than before.
