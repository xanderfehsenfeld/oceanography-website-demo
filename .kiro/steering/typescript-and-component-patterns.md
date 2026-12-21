# TypeScript & Component Patterns

## TypeScript Conventions

### Types vs interfaces
- Use `interface` for object shapes that describe data or props: `interface TrackBuffer`, `interface IMapDataProps`
- Use `type` for unions, derived types, and aliases: `type Paths = { ... } | { spacer: true }`, `type TimesResponse = TimesData[]`
- Prefix interfaces with `I` when they describe data/domain objects (existing convention: `IMapDataProps`, `IDataFileNames`)
- Do **not** create a separate `Props` type alias unless the type is reused. Inline props directly on function params:
  ```ts
  const MyComponent = ({ value, onChange }: { value: number; onChange: (v: number) => void }) => { ... }
  ```
- Use `satisfies` for Storybook meta objects: `} satisfies Meta<typeof MyComponent>`
- Use `React.FC<{ children: React.ReactNode }>` in provider-style components
- Use generics where applicable: `memoize<T extends (...args: any[]) => any>`, `chunkArray<T>(array: T[], chunkSize: number): T[][]`
- Type narrowing guards: `function isRoute(node: Paths): node is Extract<Paths, { href: string }>`
- Use `ComponentProps<typeof Link>` or `ComponentProps<"button">` to extend HTML element props

### Path alias
`@/*` maps to the project root. Use it for all imports that cross feature/layer boundaries. Use relative imports only within the same feature folder.

## Component Patterns

### Server vs client
- Pages (`page.tsx`, `layout.tsx`) are `async` server components by default — no `"use client"` directive
- Any component that uses browser APIs, React hooks with side effects, or deck.gl **must** start with `"use client"`
- The canonical pattern for browser-only features:
  ```
  page.tsx (server) → FeatureComponent.tsx ("use client") → ClientMapView (dynamic import, ssr: false)
  ```
- Use `next/dynamic` with `{ ssr: false }` for anything that renders deck.gl (it needs WebGL):
  ```ts
  // components/map/client-map-view.tsx
  const ClientMapView = dynamic(() => import("./deck/drifter-map"), {
    ssr: false,
    loading: ClientMapViewLoadingSkeleton,
  })
  ```

### Left menu
- The root layout renders it, through `components/sidebar/frame.tsx`, for `/docs` and `/interactive` alike. Do not render `<Sidebar>` in a section's own layout: it would remount between sections and lose its scroll position and folded sections.

### File naming
| Location | Convention | Example |
|---|---|---|
| `components/` | `kebab-case.tsx` | `client-map-view.tsx`, `time-controls.tsx` |
| Feature component co-located with route | `PascalCase.tsx` | `DrifterTracks.tsx`, `HeatwaveExplorer.tsx` |
| Hooks | `camelCase.ts` | `usePlayback.ts`, `useFetchData.ts` |
| Utilities / data functions | `camelCase.ts` | `fetchData.ts`, `interpolate.ts` |
| Next.js reserved files | lowercase | `page.tsx`, `layout.tsx`, `loading.tsx`, `error.tsx` |
| Stories | `PascalCase.stories.tsx` in `stories/` | `TimeControls.stories.tsx` |
| Tests | `camelCase.test.ts` / `PascalCase.test.tsx` in `__tests__/` | `usePlayback.test.ts` |

### Exports
- Default exports for pages, layouts, and major feature components
- Named exports for UI primitives, hooks, and utility functions
- No barrel `index.ts` re-exports. Import directly from the specific file.
- Exception: `providers/index.tsx` and `providers/swr/index.tsx` use `index` as the main file (idiomatic for provider modules)

### Component composition
- Feature components accept `children` for content co-location with the route:
  ```tsx
  // page.tsx
  <DrifterTracks dataFilenames={...} initialLat={48} initialLong={-123} initialZoomLevel={8}>
    <h3>About this visualization...</h3>
  </DrifterTracks>
  ```
- Pages that differ only in data and starting view share one feature component and pass the differences as props (`_tracks/DrifterTracks.tsx`, `_pathways/DrifterPathways.tsx`). Do not copy a feature component to make a variant.
- Map controls are passed via a `controls` prop on `ClientMapView`; `DeckMap` renders them in a panel docked to the bottom of the map

## State Management

No global state library. Use:

| Pattern | Use case |
|---|---|
| `useState` | UI state: playback speed, slider value, loading flags, tooltip position |
| `useRef` | DOM nodes and values that must not trigger a re-render (map container element, latest hover origin, throttle timestamps) |
| `useSWR` | Server data fetching — always wrap in a custom hook (`useFetchData`) |
| `useMemo` | Derived data: arrays, scales, decoded fields, layer data (see below) |
| `useCallback` | Only for a function that a `useMemo` or `useEffect` depends on |
| `useTheme()` | Dark/light mode from `next-themes`; read `resolvedTheme`, not `theme` |
| Context | Minimal — only `ThemeProvider`, `MetadataProvider`, `SWRConfig` |

### React Compiler memoizes callbacks and JSX
`reactCompiler` is on in `next.config.mjs`. Write callbacks and panels plainly.

- **Keep `useMemo` on derived data.** The compiler gives up, without a warning, on a value that might be changed later (for example one passed to a plain function such as `hold()`) when a hook runs in between. On pages that render every frame it can also put most of the page in one block that depends on the frame. `useMemo` tells it the value is final. Dropping it from the bloom page took script time from 6 to 41 ms a frame.
- **Never suppress a `react-hooks` dependency rule**: the compiler then skips the whole component. To read a current value without re-running an effect, use `useEffectEvent`.
- Avoid `++`/`--` on variables captured by a nested function, and reading or writing refs during render: the compiler skips those components too.
- Vitest and Storybook run the code without the compiler, so code must be correct (not only fast) without it.

### deck.gl layers are declarative
Layers are cheap descriptor objects recreated on every render inside the `layers` function passed to `DeckMap`; deck.gl diffs them by `id`. Do not store layer instances in refs or state. Map state (camera `viewState`, hover, selection, animation progress) lives in `useState`.

### SWR key convention
Keys use a tuple format with a string prefix for the SWR fetcher to dispatch on:
```ts
useSWR(['fetchData', tracksFilename, timesFilename], fetcher)
```
Export a `fetchDataKey()` function from both the hook and the prefetch module so server and client use the same key.

## Import Order

Prettier enforces this order (do not fight it — `pnpm run format` will reorder):
1. Node built-ins
2. _(blank line)_
3. `react` / `react/*`
4. `next` / `next/*`
5. Third-party modules
6. _(blank line)_
7. `@/types/*`, `@/config/*`, `@/lib/*`, `@/hooks/*`, `@/components/ui/*`, `@/components/*`
8. `@/app/*`
9. _(blank line)_
10. Relative `./` imports

CSS imports go with the group that makes sense (third-party CSS with third-party, local CSS with relative).

## Formatting Rules (Prettier)

- No semicolons (`semi: false`)
- Double quotes (`singleQuote: false`)
- 2-space indent (`tabWidth: 2`)
- Trailing commas in objects/arrays but not function params (`trailingComma: "es5"`)
- Arrow function params always parenthesized (`arrowParens: "always"`)
- LF line endings

Run `pnpm run format` to auto-fix. Run `pnpm run lint` to check ESLint.
