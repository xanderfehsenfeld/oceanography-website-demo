
# Adding New Features

Use this guide when scaffolding a new interactive visualization (drifter dataset, observations viewer, etc.).

## Checklist for a New Interactive Map Feature

### 1. Route & File Structure

Create a new sub-route under `app/interactive/`:

```
app/interactive/<featurename>/
  page.tsx                     ← server component; renders the feature component with content as children
  <FeatureName>.tsx            ← "use client" feature component (PascalCase)
  types.ts                     ← domain types specific to this feature
  __tests__/
    <FeatureName>.test.tsx
```

A new dataset for an existing feature is not a new page. All the drifters are on one page (`/interactive/drifters`, issue #261): a switch on its map picks the area, another the view. A new set of drifters is an entry in `areas.ts`:

```
app/interactive/drifters/
  page.tsx, search-meta.ts         ← the one page and its text
  DrifterExplorer.tsx              ← the area and the view, kept in the link (`?area=willapa&view=spot`), and the switches
  areas.ts                         ← each area's files, opening camera and the bounds the map flies to
  _tracks/DrifterTracks.tsx        ← view "all": time slider and playback
  _pathways/DrifterPathways.tsx    ← view "spot": pathways under the pointer
```

Only the area shown is fetched; SWR keeps one that was shown before. Picking an area keeps the map and flies it there (`focus`); the two views have maps of their own, and the second opens where the first was (`onCamera`). The addresses of the four pages of before are redirected in `next.config.mjs`.

### 1b. The home page

A new page needs a card on the home page too: an entry in `settings/home.ts` and, for a tool, a recipe in `scripts/home-media/recipes.ts` for its picture and hover clip (`pnpm run home:media <id>`, see README.md). `components/home/__tests__/home.test.ts` fails until both are there.

### 2. Feature Component

For a new set of drifters, add an area:

```ts
// app/interactive/drifters/areas.ts
{
  id: "newarea",
  label: "New area, as the About card says it",
  short: "New area",                     // on the switch
  files: { tracks: "XX_tracks.json", times: "XX_times.json" },
  camera: { lat: 48, lng: -123, zoom: 8 }, // site (Leaflet-scale) zoom; DeckMap converts it
  bounds: { west: -123.5, east: -122.5, south: 47.5, north: 48.5 },
  // speedMultiplier: 4,                  // faster playback (Puget Sound)
  // showAllLines: true,                  // draw every drifter's track in the background
}
```

A feature of a new kind gets its own `"use client"` component. `_tracks/DrifterTracks.tsx` is the template for drifters and `app/interactive/ocean/hypoxia/HypoxiaExplorer.tsx` for a gridded field: each fetches its data, owns the time shown, and hands the map its controls.

#### The map comes first

**On any page with a map, the map is the page.** It fills the window under the top bar and beside the menu; everything else lies on it or slides over it. (The owner first tried a full-width map with the text under it, then the text to its right, and on 2026-12-20 chose this.) Rules:

- The page is `ExplorerPage` (`app/interactive/ocean/_shared/ExplorerPage.tsx`: the header, seen on phones only) around the explorer, which lays itself out with `ExplorerLayout` and `about={{ title, summary }}` from the page: the summary is the About card on the map, `children` the text in the drawer. `panel` holds the panels' `home` elements, used under the map on a phone. Without `about` the layout is the older map-beside-text one; do not use it for new pages.
- Charts and tables are `landPanels` with a `title`, a `priority` and a `size` 300 px wide (see "Land panels" in `deckgl-and-map-patterns.md`). Their size must not depend on the time shown.
- A value for a region goes at the region, not in a table: `regions={placeRegions(...)}` (`_shared/regionPlaces.ts`).
- The opening camera and the one kept in the link come from `useStartCamera` (`_shared/useStartCamera.ts`), which is closer where the map fills the window.
- A plot too wide for a card (cross-sections) shares the frame with the map: a flex column in the `map` slot.
- The panel docked to the bottom of the map is **one row**: `TimeDock` (`_shared/TimeDock.tsx`) for anything with time (step back, play/pause, step forward, the time, the strip to drag). No headings, sentences, status prose or hover read-outs in it.
- What the map shows (variable, threshold, anomaly or value) is chosen in the legend card at the top left (`_shared/MapLegend.tsx`), as a compact `ToggleGroup` next to the colour bar it changes.
- What is under the pointer is shown beside the pointer (`readout` on `FieldMap` / `CurrentsMap`, or `MapReadout`), and nothing is shown over land.
- **One time graph per page that doubles as a time control**: the strip in the dock. Do not add a chart below that repeats the strip's series. A chart below the map must show something the strip cannot (a matrix of months by years, a series at the reader's pins).
- Show every region's value at once, as labels on the map, rather than a region selector plus a chart. Add a selector only when the page has no point without it.
- Anything with a play button **plays when the page opens**, unless the link names a time or the reader prefers reduced motion (`useMonthClock`'s `autoplay`, `_shared/useReducedMotion.ts`). Playback moves a fractional playhead every animation frame and blends between steps (`valuesNext` + `blend`); it never steps on a timer.
- Values that belong to the sea floor (bottom oxygen) are drawn on it: `surface="sea-floor"` on `FieldMap`.
- Pass a field's typed arrays between components held: `values={hold(field)}` (`lib/ocean/held.ts`). A bare typed array as a prop costs React's development build about 250 ms every time it changes.
- Numbers with a unit follow the reader's units setting: keep data, thresholds and scales metric, and write values through `shownUnit(units, useUnitSystem())` (`lib/units.ts`; its third argument is for a temperature **difference**). In the explanation, `<Measure of={200} unit="m" />` (`components/settings/measure.tsx`).
- The camera moves at most once for each thing the reader does, never because data arrived ("When the camera moves" in `deckgl-and-map-patterns.md`).
- Choose the default camera for a wide map (about 1100 x 620 px on a 1440 x 900 window), so the data fills it.

```tsx
<ExplorerLayout
  about={about /* title and summary, from page.tsx */}
  panel={panel /* under the map on a phone */}
  map={
    <ClientFieldMap
      heightClassName={EXPLORER_MAP_HEIGHT}
      landPanels={landPanels /* pin chart, extra charts */}
      legend={legend /* MapLegend: colour bar + the toggle that changes it */}
      readout={readout /* beside the pointer */}
      controls={
        <TimeDock label={monthLabel} playing={playing} onTogglePlay={toggle} onStep={step} unit="month">
          <TimelineStrip ... />
        </TimeDock>
      }
      // ...
    />
  }
>
  {children /* the explanation */}
</ExplorerLayout>
```

`MapPanel` (`components/map/map-panel.tsx`) gives the controls the map's control surface; `Skeleton`, `Slider`, `ToggleGroup` and `Select` come from `components/ui/` (see `styling-patterns.md`).

`ClientMapView` is the `ssr: false` dynamic import of `components/map/deck/drifter-map.tsx`; its props are `DrifterMapProps`. A feature that needs a different map (like `app/interactive/drifters/_pathways/DrifterPathways.tsx` → `pathways-map.tsx`) declares its own `dynamic(() => import(...), { ssr: false, loading: ClientMapViewLoadingSkeleton })`.

### 3. Page Template (server component)

```tsx
// page.tsx — no "use client"
import ExplorerPage from "@/app/interactive/ocean/_shared/ExplorerPage"

import FeatureName from "./FeatureName"
import { searchMeta } from "./search-meta"

export default function Page() {
  return (
    <ExplorerPage paths={["ocean", "featurename"]} meta={searchMeta}>
      <FeatureName about={{ title: "...", summary: "Two or three sentences." }}>
        <h3>About this visualization</h3>
        <p>Description of the dataset and what it shows.</p>
      </FeatureName>
    </ExplorerPage>
  )
}
```

### 4. Adding a New deck.gl Layer

Maps are built from deck.gl layers passed to `DeckMap` (`components/map/deck/deck-map.tsx`) through its `layers` prop — a function `({ isDark, viewState }) => LayersList` whose result is drawn on top of the terrain and basemap.

- Add the layer to an existing map's `layers` function (`drifter-map.tsx`, `pathways-map.tsx`), or create a new `components/map/deck/<name>-map.tsx` that renders `<DeckMap>` and load it with `next/dynamic` (`ssr: false`).
- Use stock layers (`ScatterplotLayer`, `PathLayer`, `TextLayer`, `TripsLayer`) where possible. For a reusable group, export a `fooLayers(state, isDark)` helper like `reticuleLayers` in `reticule.ts`; for a shader tweak, subclass a layer like `AntsPathLayer` in `ants-layer.ts`.
- Layers at sea level need `parameters: SEA_LEVEL_OVERLAY`; colours need light and dark values and `updateTriggers`.

See "Adding a New Layer" in `deckgl-and-map-patterns.md` for the full checklist.

### 5. Storybook Story

Add a story in `stories/<FeatureName>.stories.tsx`. Map stories render the map component directly with sample data and no decorator — see `stories/MapView.stories.tsx`, which renders `DrifterMap` with `stories/sample-points.json`.

### 6. Types File

```ts
// types.ts
export interface IDataFileNames {
  tracks: string
  times: string
}

// add feature-specific types here
```

## Adding a New UI Component

Place in `components/`:
- `kebab-case.tsx` for general components
- `components/ui/` for primitive/shadcn-style components

Export named from primitives, default from larger feature components. Add a Storybook story.

## Adding MDX Content

Add `.mdx` files to `contents/`. They are picked up by the docs route at `app/docs/[[...slug]]/page.tsx`. The search index (`public/search/`, git-ignored) is rebuilt from the MDX files whenever a build or the dev server starts — no manual step needed. Frontmatter must have a `title` and a `description`, or the build stops.

A new React page needs a `search-meta.ts` beside its `page.tsx` (see `lib/search/types.ts`); the page's `metadata` and its search entry both come from it.
