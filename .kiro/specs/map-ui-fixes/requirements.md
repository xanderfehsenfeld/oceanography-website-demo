# Map UI fixes: requirements

Bugs and small improvements reported on the current deck.gl maps. These are fixes to
what exists, separate from the larger `design-system` refresh, and should land first.

Affected pages: every page that renders through `components/map/deck/deck-map.tsx`
(drifter pages, pathways pages, Stations).

## 1. Light mode is broken after switching from dark mode

**Report.** After switching from dark to light, much of the map still looks dark. The
result is a patchwork of dark and light pieces that looks glitchy.

**Priority: highest.** It makes the map unusable until a reload.

Acceptance criteria:

1. After a theme switch in either direction, every part of the map is in the new
   theme within 500 ms: terrain, land, water, waterways, sky/background gradient,
   drifters, tracks, reticule, and all HTML overlays.
2. No tile or patch of terrain remains in the old theme, including tiles that were
   loaded earlier and are off screen at the time of the switch. Panning and zooming
   after the switch never reveals old-theme tiles.
3. This holds in 2D and 3D, in and out of fullscreen, when switching with the navbar
   toggle, the in-map fullscreen toggle, and when the operating system theme changes
   while the site is set to "system".
4. Switching back and forth ten times leaves the map correct and does not grow GPU
   memory without bound.
5. The switch does not reset the camera, the playback position, the selection or the
   reticule.
6. A regression test covers it (see `design.md`).

## 2. Map buttons and panels do not match the theme

**Report.** Buttons and other UI inside the map are the wrong colour for the theme:
buttons are white where they should be black.

What the code does today, which explains it:

- The fullscreen, 2D/3D and theme buttons use `Button variant="default"`, which is
  `bg-primary`. That token is near-black in light mode and near-white in dark mode,
  so in dark mode the buttons are white on a dark map.
- The time-controls panel is wrapped in `theme === "dark" ? "" : "dark"`, which makes
  it dark in both themes. So in dark mode a dark panel sits next to white buttons.
- The attribution strip, the tooltip, the map text box and the Stations popup each
  pick their colours a different way.

Acceptance criteria:

1. All controls drawn on the map (buttons, time-controls panel, legend, tooltip,
   text box, popups, attribution) use one shared surface style, so they always match
   each other.
2. The rule for that style is: **map controls match the theme** (decided
   2026-12-20, reversing the earlier "opposite of the map" rule). On the light
   map, controls are light with dark icons and text. On the dark map, controls are
   dark with light icons and text. This applies to every control alike, so the
   buttons and the time-controls panel always match each other.
3. Icons and text on every control meet WCAG AA contrast against their surface, and
   every control is distinguishable from the map behind it (border or shadow) in both
   themes.
4. Hover, focus-visible, pressed and disabled states are visible in both themes.
5. Colours come from one set of tokens whose values are swapped per theme, with no
   per-component `dark:` overrides and no wrapper that re-applies a `dark` class. Theme is read from `resolvedTheme` everywhere (the feature components
   read `theme`, which is `"system"` by default and never equals `"dark"`).

## 3. Lat/lon scales collide with other UI in fullscreen 2D

**Report.** In fullscreen, in 2D mode, the latitude/longitude scales overlap other
map UI.

What the code does today: in fullscreen the scales are drawn inside the map
(`FullscreenMapScale` in `components/map/map-scale.tsx`), inset 80 px from each
corner, on a line 32 px from the top and left edges, at `z-index: 500`. The
fullscreen and 2D/3D buttons occupy the top-left from 10 px to about 110 px down, so
the vertical scale starts on top of the 2D/3D button. The vertical scale also runs
to 80 px above the bottom edge, across the attribution strip and the time-controls
panel, and the horizontal scale runs under the theme button at the top right. Being
at `z-index: 500`, the scales draw over those controls.

Acceptance criteria:

0. The fullscreen scales are kept, in a shorter form (decided).
1. In fullscreen, no scale line, tick or label overlaps or touches any button, the
   time-controls panel, the attribution strip, the tooltip or a popup, at any window
   size from 768 px wide upward, and when the controls panel changes height.
2. Scales are drawn below interactive controls in stacking order and never intercept
   pointer events.
3. Tick labels stay readable over both the light and dark map (halo or backing).
4. The scale still reports correct values: a tick's label equals the longitude or
   latitude under that tick, within 0.01°.
5. Outside fullscreen the scales stay where they are (outside the map, above and to
   the left).
6. Each scale is only as long as the free space between the controls on its edge,
   with at least 16 px clearance at both ends, and is hidden if that leaves less than
   120 px.

## 4. Correct cursor when hovering the map

**Report.** The cursor over the map is wrong.

What the code does today: the drifter and pathways maps pass `cursor="crosshair"`
as the resting cursor; Stations uses `grab`; `DeckMap` shows `grabbing` while
dragging. So on the drifter pages the resting cursor is a crosshair even though the
main gesture is panning.

Acceptance criteria:

1. Resting over the map where dragging pans: `grab`.
2. While dragging, rotating or pinching: `grabbing`.
3. Over something clickable (a drifter, a station, a track start): `pointer`.
4. `crosshair` is not used as a resting cursor on any page. Where the pointer
   position selects things (drifter pages, pathways pages), the reticule drawn on the
   map shows that, and the cursor follows rules 1–3.
5. Over map controls: the control's own cursor (`pointer` for buttons, `ew-resize`
   or `grab` for the slider thumb), never the map's.
6. The cursor never flickers between states while the pointer is still, including
   during playback when drifters move under it.
7. The same rules apply on every map page, implemented once in `DeckMap`.

## 5. Pathways pages: a visible, larger reticule

**Report.** It is hard to select pathways. The pathways pages should show a reticule
like the drifter pages do, and it should be a little larger than the current
selection area.

What the code does today: `components/map/deck/pathways-map.tsx` selects drifters
within `SEARCH_RADIUS_PX = 16` screen pixels of the pointer and draws nothing to show
that area; the only hint is the crosshair cursor. The drifter pages draw a reticule
(`components/map/deck/reticule.ts`) sized at 20% of the map's shorter side, with a
50 px minimum.

Acceptance criteria:

1. The pathways pages draw a reticule at the pointer showing exactly the area used
   to select drifters: every drifter inside the ring at the start time is selected
   (up to the existing trail cap), and none outside it.
2. The selection radius is larger than today's 16 px: about 36 px on a desktop map,
   scaling with the map's size and never under 28 px. The exact value is tuned by
   trying to select a pathway in a narrow channel (Tacoma Narrows, Admiralty Inlet)
   and in open water; one constant controls it.
3. The reticule uses the same look as on the drifter pages (ring, readout of position
   and radius), drawn above the data and labels, and stays a circle on the ground
   when the map is tilted.
4. On touch, a tap places the reticule and it stays until the next tap.
5. The reticule is hidden while the map is being dragged, rotated or zoomed, and when
   the pointer leaves the map, as on the drifter pages.
6. The text beside the map that reports "N drifters within R mi" matches the ring
   drawn.
7. Moving the pointer a few pixels does not restart the trails (keep the existing
   movement threshold), so the animation is not jumpy.
8. The drifter pages' reticule size is unchanged unless testing shows it also needs
   adjusting.

## Decisions recorded

- ~~Controls are the opposite of the map theme (section 2).~~ Reversed on 2026-12-20: controls match the theme (dark controls in dark mode).
- Pathways pages get a reticule, slightly larger than the current selection area, in
  place of the crosshair cursor (sections 4 and 5).
- Fullscreen scales are kept, shortened to fit between the controls (section 3).
