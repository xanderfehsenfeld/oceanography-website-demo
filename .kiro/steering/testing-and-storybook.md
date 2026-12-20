# Testing & Storybook

## Test Framework

**Vitest 4** with `@testing-library/react`, `jsdom`, and **MSW 2** for HTTP mocking.

```ts
import { describe, expect, test, it, beforeEach, afterEach, beforeAll, afterAll, vi } from "vitest"
```

Always import explicitly from `"vitest"` — do not rely on globals.

## Test File Locations

Tests live in `__tests__/` subdirectories co-located with the source they test:

```
app/
  interactive/
    __tests__/
      fetchData.test.ts       ← tests for fetchData.ts
    drifters/
      __tests__/
        usePlayback.test.ts   ← tests for usePlayback.ts
      _pathways/
        __tests__/
          forecastTime.test.ts
          trailIndex.test.ts
      _tracks/
        __tests__/
          DrifterTracks.test.tsx
  __tests__/
    page.test.tsx
components/
  map/
    __tests__/
      map-utils.test.ts       ← pure helpers; no deck.gl involved
lib/
  __tests__/
    ...
```

Name test files after the source file: `fetchData.ts` → `fetchData.test.ts`, `DrifterTracks.tsx` → `DrifterTracks.test.tsx`.

## MSW Pattern for HTTP Mocking

```ts
import { http, HttpResponse } from "msw"
import { setupServer } from "msw/node"

const handlers = [
  http.get("/api/forecast/drifters/*", () =>
    HttpResponse.json(sampleLiveoceanResponse)
  ),
]

const server = setupServer(...handlers)

beforeAll(() => server.listen())
afterEach(() => server.resetHandlers())
afterAll(() => server.close())
```

Mock data lives in `app/mock/` as JSON files (e.g., `sampleLiveoceanResponse.json`). Import with `import data from "@/app/mock/sampleLiveoceanResponse.json"`.

## Testing Custom Hooks

Use `renderHook` from `@testing-library/react`. For time-dependent hooks (like `usePlayback`, which runs a `requestAnimationFrame` loop and reads `Date.now()`), use fake timers — Vitest's fake timers cover both:

```ts
vi.useFakeTimers()
const { result } = renderHook(() => usePlayback(1, 100))
vi.advanceTimersByTime(500)
// assert result.current
vi.useRealTimers()
```

## Testing Components

No test currently mocks deck.gl, and none renders a deck.gl canvas (jsdom has no WebGL). Instead:

- Map logic is kept in pure functions and tested directly: `components/map/map-utils.ts`, `app/interactive/drifters/_pathways/trailIndex.ts`, `forecastTime.ts`.
- Feature component tests mock the data layer, not the map. The map is loaded through `next/dynamic` with `ssr: false`, so it is not part of the synchronous render that the test asserts on:

```ts
// DrifterTracks.test.tsx
vi.mock(import("@/app/interactive/fetchData"), async (importOriginal) => ({
  ...(await importOriginal()),
  fetchData: vi.fn(),
}))
// then: vi.mocked(fetchData).mockResolvedValue({ times: ["time"], tracks: EMPTY_TRACKS })
```

If a test ever needs to keep the map out entirely, mock the wrapper at the module level:

```ts
vi.mock(import("@/components/map/client-map-view"), () => ({
  default: () => <div data-testid="mock-map" />,
}))
```

Use `@testing-library/react` `render` and standard queries (`getByText`, `findByText`, etc.).

## vitest.config.mts Notes

- `@vitejs/plugin-react` for JSX transform
- `tsconfigPaths: true` — `@/` alias works in tests
- `environment: "jsdom"`
- `restoreMocks: true` — mocks are restored after each test automatically
- MDX file changes trigger docs test re-runs via `watchTriggerPatterns`

## Running Tests

```bash
pnpm run test          # watch mode
pnpm run test -- --run # single run (CI)
```

---

## Storybook

**Storybook 10** with `@storybook/nextjs-vite` (Vite-based, not Webpack).

### Story File Location

All stories live in `stories/` at the project root — **not** co-located with components:

```
stories/
  Button.stories.tsx
  TimeControls.stories.tsx
  MapView.stories.tsx      ← DrifterMap (deck.gl)
  Video.stories.tsx
  Configure.mdx
  sample-points.json       ← per-frame GeoJSON fixture, converted to a TrackBuffer in the map stories
  assets/
```

### Story File Pattern

```ts
import type { Meta, StoryObj } from "@storybook/nextjs-vite"

const meta = {
  title: "Components/ComponentName",   // group/name hierarchy
  component: TheComponent,
  tags: ["autodocs"],                  // auto-generate docs page
  args: {
    // default args shared by all stories
  },
} satisfies Meta<typeof TheComponent>  // use `satisfies`, not `as`

export default meta
type Story = StoryObj<typeof meta>

export const DefaultState: Story = {
  args: {
    // story-specific overrides
  },
}
```

Use `satisfies Meta<typeof Component>` — not `as Meta<typeof Component>`.

### Map Stories

`stories/MapView.stories.tsx` renders `DrifterMap` from `@/components/map/deck/drifter-map` directly (not the `ClientMapView` dynamic wrapper) with no decorator. Data is a `TrackBuffer`, converted from `stories/sample-points.json` (`toTracks`) or written inline:

```tsx
import DrifterMap from "@/components/map/deck/drifter-map"
import { TrackBuffer } from "@/app/interactive/fetchData"

import samplePoints from "./sample-points.json"

const sampleTracks = toTracks(samplePoints as SampleFrame[])

const meta = {
  title: "Components/MapView",
  component: DrifterMap,
  tags: ["autodocs"],
  args: { zoom: 12, initialLat: 46.48, initialLong: -124.1 },
} satisfies Meta<typeof DrifterMap>

export const ShowLines: Story = {
  args: { showAllLines: true, tracks: sampleTracks },
}
```

These stories need WebGL and fetch the real terrain and basemap tiles over the network.

### CSS in Stories

`styles/globals.css` is imported globally in `.storybook/preview.tsx`, and components are styled from its tokens, so stories need no CSS imports of their own.

### Global Decorator

All stories are wrapped in `Inter` font and `ThemeProvider` (defined in `.storybook/preview.tsx`). Stories do not need to set up their own theme provider.

A11y addon is configured in "todo" mode — violations appear in the UI but do not fail builds.

### Running Storybook

```bash
pnpm run storybook      # dev server on port 6006
pnpm run build-storybook # static build
```
