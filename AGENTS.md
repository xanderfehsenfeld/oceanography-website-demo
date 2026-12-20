# AGENTS.md

Guidance for AI coding agents (aider, qwen, Kiro, etc.) working in this repository.

## Read the steering files first

This project uses Kiro steering files in `.kiro/steering/` as the source of
truth for conventions. Before making changes, read the ones relevant to your
task:

| File                                                  | Covers                                                 |
| ----------------------------------------------------- | ------------------------------------------------------ |
| `.kiro/steering/project-overview.md`                  | Stack, domain, data pipeline, API rewrites             |
| `.kiro/steering/typescript-and-component-patterns.md` | TS conventions, file naming, imports, exports          |
| `.kiro/steering/styling-patterns.md`                  | Tailwind v4, design tokens, dark mode, Radix UI        |
| `.kiro/steering/deckgl-and-map-patterns.md`           | deck.gl 9 maps: terrain, basemap, layers, playback     |
| `.kiro/steering/data-fetching-patterns.md`            | SWR, fetch functions, prefetch, service worker         |
| `.kiro/steering/testing-and-storybook.md`             | Vitest, MSW, test locations, Storybook                 |
| `.kiro/steering/adding-new-features.md`               | Scaffolding checklist for new visualizations           |

If your tool supports `#Folder` or file-reference context, attach
`.kiro/steering/` to the conversation.

## Common commands

```bash
pnpm install            # install dependencies
pnpm run dev            # dev server on http://localhost:3000 (Turbopack)
pnpm run lint           # ESLint
pnpm run test           # Vitest (watch mode)
pnpm run test -- --run  # Vitest single run
```

Notes:

- Formatting and Node engine versions are **not enforced** during automated
  runs. Do not fail a task because of Prettier or `engines` mismatches.
- There are no end-to-end tests on `main`: no `test:e2e` script, `e2e/`
  directory or `playwright.config.ts`.
