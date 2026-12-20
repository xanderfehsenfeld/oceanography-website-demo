# Feature specs

Requirements and design notes for planned work. Each folder has:

- `requirements.md`: user stories with numbered, testable acceptance criteria, and
  open questions that need a decision.
- `design.md`: recommended approach, files touched, data formats, risks, and how to
  verify.

These are plans, not conventions. Conventions live in `.kiro/steering/`.

| Spec                               | What it covers                                                          | Depends on            |
| ---------------------------------- | ----------------------------------------------------------------------- | --------------------- |
| [map-ui-fixes](map-ui-fixes/)      | Theme switch glitch, control colours, scales, cursor, pathways reticule | nothing               |
| [map-layers](map-layers/)          | Land above data; place labels; sharp detail, no spikes; bathymetry      | terrain-tiles repo    |
| [design-system](design-system/)    | Component consolidation (no Material UI) and a visual refresh           | nothing               |
| [site-search](site-search/)        | Fuzzy + semantic search across every page, in the browser               | nothing               |
| [visualizations](visualizations/)  | Forecast explorer (replaces movies), currents, sections, hypoxia, bloom | ocean explorers, map-layers |

## Built on: the ocean explorers (PR #102, merged)

PR #102 is merged: Marine Heatwaves and Daily Ocean Surface Explorer on deck.gl
(`components/map/deck/field-layer.ts`, `field-map.tsx`, `water-mask.ts`),
`lib/ocean/*`, `components/charts/*`, and the pipeline in `backend/oceanpipe/`. These
specs build on that code and do not redesign it. Where a spec says "Depends on
PR #102", read it as "uses these modules on main"; paths written as
`pipeline/oceanpipe/` are now `backend/oceanpipe/`.

## Decisions

Recorded 2026-12-19. Where an open question in a spec is answered here, this section
wins.

Map UI:

- Controls on the map are the opposite of the map theme.
- Pathways pages use a visible reticule, a little larger than the old selection area.
- Fullscreen lat/lon scales stay, shortened to fit between the controls.

Terrain and zoom:

- Terrain detail goes where the site's subject is: zooms 12–13 only within a few
  kilometres of the Salish Sea and outer-coast shorelines (Puget Sound, Hood Canal,
  San Juan and Gulf Islands, Juan de Fuca, Strait of Georgia shores, Willapa Bay,
  Grays Harbor, Columbia mouth). Mountains and the interior stay at zoom 11 or
  lower. No zoom 14 terrain.
- The tile set stays on GitHub Pages and under its 1 GB limit, with a size check in
  the build.
- Maximum camera zoom stays as it is; away from the detailed band the coast is still
  sharp (it is vector geometry) and only the relief is softer.
- Terrain must not cause a performance drop while loading (map-layers section 7):
  coarser meshes away from the water, tile work off the main thread or spread over
  frames, and no terrain work for tiles that are not needed.

Bathymetry:

- The sea floor comes from surveyed bathymetry, chosen for looks, and is attributed.
  It is decoration, not model data; the model's own grid is not used for it.
- Strength: barely visible from straight above, clearly visible when tilted. Default
  on for drifter, pathways and stations pages; off on pages that colour the water by
  a variable.

Places and coastline:

- The coastline of record is the basemap's (OpenStreetMap), as `water-mask.ts`
  already assumes.
- Informal oceanographic basin names are included, added by hand.
- Indigenous place names are not in the first version; the data format leaves room
  for a second name.

Search:

- Meaning-based search uses a small model downloaded once on first use, self-hosted
  with the site, skipped on data-saver connections. If it proves too heavy, fall back
  to fuzzy search plus the synonym list.
- Place and station results open the Puget Sound drifter map unless the place is on
  the outer coast, which opens the Willapa & Grays map.

Design:

- No Material UI. One sans family for interface and body, a serif for headings and
  place labels. The home page leads with drifters until a forecast explorer exists.
- Google Tag Manager is turned off until a real id is supplied.

Still open (need people outside this repo): who produces daily forecast frames for
the forecast explorer, and whether there is a UW or LiveOcean visual identity to
follow.

## Suggested build order

1. **map-ui-fixes**: the theme-switch glitch first; these are bugs on pages that are
   live today.
2. **map-layers**: land mask, terrain spikes, loading performance and detail at
   maximum zoom, then place labels, then bathymetry. Improves every existing map.
   The terrain parts also need changes in the `terrain-tiles` repository.
3. **design-system, consolidation part**: do this before new pages copy the old
   patterns.
4. **site-search**: independent; benefits from the page metadata work in step 3.
5. **visualizations**: forecast explorer, then animated
   currents, cross-sections and depth, hypoxia and bloom timing.
6. **design-system, visual refresh**: rolled out page by page once one prototype page
   is agreed.

## Principles shared by all specs

- **Real-time interaction over playback.** Anything time-based is scrubbable, and a
  scrub or a control change shows its result on the next frame. No frame-stepped,
  video-like animation.
- **One clock, linked views.** A page has one current time. The map, the chart cursor
  and the readouts all follow it.
- **Views are linkable.** Variable, time, pins and camera live in the URL.
- **Quiet by default.** Labels, legends and controls stay out of the way of the data.

## Reference: pfmweb.ucsd.edu

The Pathogen Forecast Model dashboard was the reference for layout and interaction.
What it does, from reading its source:

- One page: a Leaflet map on satellite tiles, a time slider, site cards with a risk
  level, and a Chart.js time series with a vertical time cursor and risk bands.
- All state (current frame, current site) is in one store; every component
  subscribes to it. Clicking a site on the map, a card or the chart selects it
  everywhere.
- The whole 5-day forecast is 121 hourly PNG frames in one 5.4 MB zip, unpacked in
  the browser and swapped into a single image overlay. Scrubbing is instant because
  nothing is fetched after load.
- English and Spanish, switched in place.

What to take from it: preload the full time range, one shared state, map and chart
linked, plain-language risk summary next to the map. What to do better: its playback
steps at 10 frames a second with no blending between frames, and colours are baked
into the PNGs, so the scale, theme and hover values cannot change.
