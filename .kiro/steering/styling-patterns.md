# Styling Patterns

## Tailwind CSS v4

This project uses **Tailwind CSS v4** with the new import syntax. Key differences from v3:

- No `tailwind.config.js` — all config lives in `styles/globals.css`
- Import syntax: `@import "tailwindcss"` (not `@tailwind base/components/utilities`)
- Theme tokens defined via `@theme inline { ... }` block
- Plugins registered via `@plugin "@tailwindcss/typography"`
- Custom variants via `@custom-variant dark (&:is(.dark *));`

Do not create a `tailwind.config.js`. Do not use v3 `@tailwind` directives.

## Design Tokens

All semantic color tokens are CSS custom properties using `oklch()` values. They are defined in `:root` (light) and `.dark` (dark), then bridged into Tailwind via `@theme inline`. Always use the semantic token names:

```css
/* Use semantic tokens, not raw colors */
bg-background        /* var(--background) */
text-foreground      /* var(--foreground) */
bg-card              /* var(--card) */
border-border        /* var(--border) */
text-muted-foreground
bg-primary / text-primary-foreground
bg-secondary / text-secondary-foreground
```

Do not hardcode colors like `bg-white` or `bg-gray-900` — always use the semantic tokens so dark mode works automatically.

## Dark Mode Strategy

Class-based dark mode: `.dark` class on `<html>`. Managed by `next-themes` with `attribute="class"`.

Read the theme as `resolvedTheme` from `useTheme()`, never `theme`: `theme` is `"system"` until someone chooses, so comparing it with `"dark"` is wrong on a dark system.

### Controls on the map

Anything drawn on the map follows the theme: light on the light map, dark on the dark map, on its own translucent surface. Do not wrap such content in a `dark` class or a nested theme. Use the map surface:

```tsx
import { MapPanel } from "@/components/map/map-panel"

<MapPanel className="flex flex-col gap-2 p-4">
  {/* ordinary components: Slider, ToggleGroup, Skeleton, text */}
</MapPanel>
```

`MapPanel` is a div with the `.map-surface` class (use the class directly for a legend, tooltip or other small box). `.map-surface` takes its colours from the `--map-panel*` tokens and re-points the ordinary tokens (`--background`, `--foreground`, `--border`, `--muted`, `--ring`, `--control-selected`, ...) for its subtree, so any component styled with the semantic tokens gets the map colours without knowing it is on the map. Buttons on the map use `<Button variant="map">`.

Because of this, do not use the `dark:` variant in a component that can sit on a map panel: the panel's colours come from the `--map-panel*` tokens, which are not the page's. Use a token.

Two tokens exist only for controls: `--control-accent` (the blue of the slider fill and of a highlighted option, the same in both themes) and `--control-selected` (the selected item of a segmented control).

### The map is the page

On a page with a map, the map takes most of the first screen and the controls on it stay small: a legend card top left, one row of time controls docked at the bottom, a read-out beside the pointer. Text, tables and charts go in a column to the right of the map (under it on narrow screens). The full rules are in `adding-new-features.md` ("The map comes first").

## Utility Patterns

### `cn()` helper
Use the `cn()` utility from `@/lib/utils` for all conditional class merging:

```ts
import { cn } from "@/lib/utils"
// cn = twMerge(clsx(...inputs))
cn("base-class", condition && "conditional-class", props.className)
```

### `cva` for variants
Use `class-variance-authority` for components with multiple style variants:

```ts
import { cva, type VariantProps } from "class-variance-authority"

const buttonVariants = cva("base-classes", {
  variants: {
    variant: { default: "...", outline: "..." },
    size: { sm: "...", md: "...", lg: "..." },
  },
  defaultVariants: { variant: "default", size: "md" },
})
```

### No CSS modules
Components use Tailwind utility classes inline in JSX. No CSS modules are used.

### Scoped CSS files
One component has a companion `.css` file: `components/video.css`. Use this pattern only when Tailwind utilities genuinely can't reach the target selectors; restyling a library's components through its class names is a sign the component should be one of ours instead.

## Typography

Prose content uses the `@tailwindcss/typography` plugin. The `.typography` compound class in `styles/globals.css` applies customizations including dark mode prose, code block styling, list markers, image borders, and scroll margin for headings.

Apply `.typography` to MDX content containers. Use the standard `prose` class in simpler contexts.

## Components

One approach: shadcn/ui-style source files in `components/ui/`, built on the unstyled `@radix-ui/react-*` primitives and styled with Tailwind classes on the tokens. There is one component for each need:

| Need | Component |
| --- | --- |
| Button (and buttons on the map) | `ui/button` (`variant="map"` on the map) |
| Slider, single or range | `ui/slider`: one thumb per entry in `value`; label thumbs with `thumbs={[{ "aria-label": ... }]}` |
| Segmented control (one choice, always set) | `ui/toggle-group`: `ToggleGroup` + `ToggleGroupItem`, `size="sm"` or `"lg"` |
| Dropdown | `ui/select`: `Select`, `SelectTrigger`, `SelectContent`, `SelectItem` |
| Loading placeholder | `ui/skeleton`: wrap the content, pass `loading` |
| Panel on the map | `components/map/map-panel` |
| Tooltip at a point on the map | `ui/tooltip` (positioned at `x`, `y`; not a hover tooltip) |
| Dialog, sheet, tabs, collapsible, scroll area, separator, breadcrumb, command | the file of that name in `ui/` |

Add a component with the shadcn CLI (`pnpm dlx shadcn@latest add <name>`; `components.json` is set up for it), then adjust it to the tokens. Keep the `@radix-ui/react-<name>` import style the other files use, and take icons from `react-icons/lu` (the Lucide set) rather than adding `lucide-react`.

`@radix-ui/themes` is no longer a dependency; do not add it back. What its root `<Theme>` gave every page now lives on `.site-root` in `styles/globals.css` (the element `providers/theme` renders the app in): the system font stack, the page's text colour and background (`--page-foreground`, `--page`), the selection colour and a stacking context. Content portalled to `<body>` (dialogs, the select's list) is outside it and uses `body`'s styles (Inter, `--foreground`). Change these in the visual refresh, not piecemeal; see `.kiro/specs/design-system/`.

## Animation

`tailwindcss-animate` and `tw-animate-css` are both available. Use their utility classes for enter/exit animations. `tw-animate-css` is imported globally in `globals.css`.
