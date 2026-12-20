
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

If the feature has dataset variants (like `pugetsound` vs `willapaandgrays`):
```
app/interactive/<featurename>/
  <variant>/
    page.tsx
    <FeatureName><Variant>.tsx
    types.ts
    __tests__/
```

### 2. Feature Component Template

```tsx
"use client"

import { ReactNode, useEffect, useMemo, useState } from "react"
import { Skeleton } from "@radix-ui/themes"
import { useTheme } from "next-themes"

import ClientMapView from "@/components/map/client-map-view"
import TimeControls from "@/components/map/time-controls"

import { useFetchData } from "../../useFetchData"
import { usePlayback } from "../usePlayback"
import { IDataFileNames } from "./types"

const initialZoomLevel = 8  // adjust per region
const initialLat = 48       // adjust per region
const initialLong = -123    // adjust per region

export const dataFilenames: IDataFileNames = {
  tracks: "XX_tracks.json",
  times: "XX_times.json",
}

function FeatureName({ children }: { children: ReactNode }) {
  const { isLoading: isLoadingTracks, times, points } = useFetchData(
    dataFilenames.tracks,
    dataFilenames.times
  )

  const [playbackSpeed, setPlaybackSpeed] = useState(0)
  const maxSliderValue = points.length - 1

  // third argument is an optional speed multiplier (Puget Sound uses 4)
  const [sliderValue, setSliderValue] = usePlayback(playbackSpeed, maxSliderValue, 4)
  const [isLoadingRender, setIsLoadingRender] = useState(true)

  const isLoading = isLoadingTracks || isLoadingRender

  const timeDeltaMS = useMemo(() => {
    const start = new Date(times[0])
    const end = new Date(times[1])
    return end.getTime() - start.getTime()
  }, [times])

  useEffect(() => {
    if (isLoading) {
      setPlaybackSpeed(0)
      setSliderValue(0)
    } else {
      setPlaybackSpeed(1)
    }
  }, [isLoading])

  const { theme } = useTheme()

  return (
    <div className="gap-4 lg:flex">
      <ClientMapView
        frame={sliderValue}
        timeDeltaMS={timeDeltaMS}
        onLoadData={() => setIsLoadingRender(false)}
        initialLat={initialLat}
        initialLong={initialLong}
        zoom={initialZoomLevel}     // site (Leaflet-scale) zoom; DeckMap converts it
        allPoints={points}
        isPlaying={playbackSpeed !== 0}
        // showAllLines               // draw every drifter's track in the background
        controls={
          <div className={theme === "dark" ? "" : "dark"}>
            <div className="flex flex-col gap-2 border bg-background p-4 pb-6">
              <div className="typography">
                <Skeleton loading={isLoading}>
                  <h3>Time Slider: {times[sliderValue]}</h3>
                </Skeleton>
              </div>
              <TimeControls
                isLoading={isLoading}
                value={sliderValue}
                onPlaybackChange={setPlaybackSpeed}
                maxSliderValue={maxSliderValue}
                onSliderChange={(v) => {
                  setPlaybackSpeed(0)
                  setSliderValue(v)
                }}
                playbackSpeed={playbackSpeed}
              />
            </div>
          </div>
        }
      />
      <div className="flex-1 gap-2">{children}</div>
    </div>
  )
}

export default FeatureName
```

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
