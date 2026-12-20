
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

A new dataset for an existing feature is not a new component. The drifter pages share two feature components that take the dataset and the starting view as props; a new drifter page is only a `page.tsx` (and its `search-meta.ts`):

```
app/interactive/drifters/
  _tracks/DrifterTracks.tsx        ← time slider and playback (Puget Sound, Willapa & Grays, custom)
  _pathways/DrifterPathways.tsx    ← pathways under the pointer
  <variant>/page.tsx               ← the props and the page's text
```

### 2. Feature Component

For a new drifter tracks page, use `DrifterTracks` from the page:

```tsx
// app/interactive/drifters/<variant>/page.tsx
<DrifterTracks
  dataFilenames={{ tracks: "XX_tracks.json", times: "XX_times.json" }}
  initialLat={48}
  initialLong={-123}
  initialZoomLevel={8}        // site (Leaflet-scale) zoom; DeckMap converts it
  // speedMultiplier={4}      // faster playback (Puget Sound)
  // showAllLines             // draw every drifter's track in the background
>
  <h3>About this visualization</h3>
  <p>...</p>
</DrifterTracks>
```

A feature of a new kind gets its own `"use client"` component. `_tracks/DrifterTracks.tsx` is the template: it fetches with `useFetchData`, tracks the two loading phases, owns the slider value through `usePlayback`, and passes the map its controls:

```tsx
<ClientMapView
  frame={sliderValue}
  // ...
  controls={
    <MapPanel className="flex flex-col gap-2 p-4 pb-6">
      <Skeleton loading={isLoading}>
        <h3 className="text-lg font-semibold">Time Slider: {times[sliderValue]}</h3>
      </Skeleton>
      <TimeControls ... />
    </MapPanel>
  }
/>
```

`MapPanel` (`components/map/map-panel.tsx`) gives the controls the map's inverted surface; `Skeleton`, `Slider`, `ToggleGroup` and `Select` come from `components/ui/` (see `styling-patterns.md`).

`ClientMapView` is the `ssr: false` dynamic import of `components/map/deck/drifter-map.tsx`; its props are `DrifterMapProps`. A feature that needs a different map (like `app/interactive/drifters/_pathways/DrifterPathways.tsx` → `pathways-map.tsx`) declares its own `dynamic(() => import(...), { ssr: false, loading: ClientMapViewLoadingSkeleton })`.

### 3. Page Template (server component)

```tsx
// page.tsx — no "use client"
import FeatureName from "./FeatureName"

export default function Page() {
  return (
    <FeatureName>
      <h3>About this visualization</h3>
      <p>Description of the dataset and what it shows.</p>
    </FeatureName>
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
