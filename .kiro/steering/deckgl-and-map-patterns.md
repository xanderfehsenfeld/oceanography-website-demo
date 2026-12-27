# deck.gl & Map Patterns

## Versions

`@deck.gl/*` **^9.4.2** (`core`, `react`, `layers`, `geo-layers`, `extensions`, `mesh-layers`) with `@loaders.gl/core` / `@loaders.gl/mvt` 4.5.5. There is no PIXI, Leaflet or MapLibre in the project any more — do not reintroduce them. All map code lives in `components/map/` and `components/map/deck/`.

## Component Stack

```
page.tsx (server)
  └── Feature component ("use client")        e.g. _tracks/DrifterTracks.tsx, _pathways/DrifterPathways.tsx
        └── next/dynamic, ssr: false           ClientMapView (→ DrifterMap) or an inline dynamic() of PathwaysMap
              └── DrifterMap / PathwaysMap     components/map/deck/drifter-map.tsx, pathways-map.tsx
                    └── DeckMap                components/map/deck/deck-map.tsx — <DeckGL>, terrain, basemap, chrome
```

- `components/map/client-map-view.tsx` is only a `dynamic(() => import("./deck/drifter-map"), { ssr: false })` wrapper plus `ClientMapViewLoadingSkeleton`. deck.gl needs WebGL, so maps never render on the server.
- `DeckMap` owns the camera (`viewState` in `useState`, controlled `<DeckGL>`), terrain, basemap, lighting, fullscreen, the 2D/3D button, scale axes, attribution and the bottom `controls` slot. Feature maps never render `<DeckGL>` themselves — they pass props to `DeckMap`.

### `DeckMap` props (`DeckMapProps`)

| Prop                                  | Purpose                                                                                                                                                                                                                                           |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `initialLat`, `initialLong`, `zoom`   | Initial camera. `zoom` is in the **site (Leaflet) scale**                                                                                                                                                                                         |
| `initialPitch`                        | Default `DEFAULT_3D_PITCH` (45). `PathwaysMap` passes `0`                                                                                                                                                                                         |
| `layers`                              | `(ctx: { isDark, viewState }) => LayersList` — called every render, drawn on top of the basemap                                                                                                                                                   |
| `fillBounds`                          | Opens filled with this area instead of at `initialLong` and `zoom`, whatever the map's size                                                                                                                                                       |
| `focus`, `staysPut`                   | What to fly to when its `key` changes. When it becomes `null` the map goes back to where it opened, or with `staysPut` stays (see "When the camera moves"). With a `bearing` and `points` it faces a line: the points, not the bounds, are fitted |
| `depthScale`                          | Draws the sea floor this many times deeper than on other maps, under a cross-section (default 1)                                                                                                                                                  |
| `onHover`, `onClick`                  | deck.gl `PickingInfo` callbacks                                                                                                                                                                                                                   |
| `overlayLayers`                       | Same signature as `layers`, drawn last and not clipped to water: reticule, outlines, lines that cross land                                                                                                                                        |
| `hoverTarget`                         | `"none"` (default) or `"clickable"`: what the pointer is over, from the page's own hover state. `DeckMap` turns it into the cursor (`grab` / `pointer` / `grabbing`)                                                                              |
| `bathymetry`                          | `"on"` (default), `"subtle"` or `"off"`: the sea floor under the water. `"off"` where a field or particles cover the water                                                                                                                        |
| `heightClassName`                     | Tailwind min-h/max-h classes for the map's height (default 80% of the window); explorer pages pass `EXPLORER_MAP_HEIGHT`, the cross-sections page a shorter one so its plot shares the first screen                                               |
| `onInteractingChange`                 | `true` while dragging / panning / rotating / zooming                                                                                                                                                                                              |
| `onPointerLeave`, `onViewStateChange` | Pointer left the map; clamped view state after each change                                                                                                                                                                                        |
| `controls`                            | ReactNode docked to the bottom of the map (time slider etc.)                                                                                                                                                                                      |
| `overlay`                             | ReactNode, or `({ viewport }) => ReactNode` for HTML positioned with a `WebMercatorViewport`                                                                                                                                                      |
| `placeLabels`                         | Place names and their toggle button; default `true`                                                                                                                                                                                               |
| `fixedBounds`                         | Locks the map flat to an area, as a figure in an article: no pan, zoom, tilt or buttons (`BasinsMap`). Hover and tap still work                                                                                                                   |
| `zoomable`                            | With `fixedBounds`: zoom in up to 8 times and pan, flat, never past the whole view (`hold-view.ts`; the forecast movies). The plain wheel still scrolls the page; Ctrl/Cmd + wheel zooms                                                          |
| `landPanels`                          | `LandPanel[]`: legend, switches, charts. Drawn on the land when the view (flat or tilted) has room, at their home otherwise (see "Land panels")                                                                                                   |

### When the camera moves

**The camera is the reader's. It moves at most once for each thing they do**, because every further flight loses them their place. This holds for every map:

- Data that arrives, plays, or is cleared never moves the camera, and neither does a panel or card that opens or closes. Fit the view when the reader acts, not again when the data comes.
- If where to look is only known with the data, wait and fly once then. Do not fly to a guess and correct it.
- Tilting counts as a move. Tilt in the same flight.
- The one exception is the figure in "About the Map" (`TerrainMap`), whose camera circles (`isOrbiting`, `use-orbit.ts`) until the reader takes hold of it. It has a button to stop it, stands still with reduced motion, and is not for maps with data.
- Until the reader has moved a map, it may be fitted again without a transition when its size changes (`fillBounds`).

In Ask the Data (`WaterMap.tsx`, `scenes.ts`) one question and its answer are one thing:

- The camera flies to the water the question names while the answer is worked out, already tilted if the answer is likely to need it (`wantsTilt`). If it will likely be drifters, which leave that water, it waits for the answer (`wantsDrifters`). For a cross-section, seen low and from its side, it waits too (`wantsSection`), and passes over what the answer shows before it.
- What comes with the answer (`isArriving`) is shown from there. The camera moves a second time only if the answer cannot be seen from where it is: out of view or a speck (`isInView`), or needing a tilt on a flat map.
- Until there is something of the answer to show, light sweeps over all the water (`ShimmerLayer`, `isLoading`), like a skeleton. It asks for its own frames, so nothing in React changes meanwhile, and it stands still with reduced motion.
- Pointing at a phrase moves nothing. A click on one may fly to it, once.
- What is pointed at is shown only until the pointer leaves it. Then the scene last picked is back as it was, with its hour and the sea floor's switch.
- A place that an answer names as where drifters end up ("Admiralty Inlet (25)") is a phrase like any other: its scene is the drifters' own with `into`, and shows only those that are there at the end of its hours. The backend makes these links (`_places_in` in `backend/world/ask/unmarked.py`), as it has the counts and the hours.
- A buoy (`buoys.ts`, `BuoyMarkers.tsx`) is not on the map until its name in an answer is pointed at. Then a small dot stays until the next question, and only one buoy at a time says what it measures. A click moves the camera only if the buoy is out of view or under a panel.
- The × clears the data and leaves the camera (`staysPut`). "Clear" starts the page over, and goes back to the opening view.

### Zoom scale

deck.gl zoom uses 512 px tiles, the old Leaflet maps used 256 px, so deck zoom = site zoom − 1. Pages and props use the site scale; convert with `toDeckZoom` / `toSiteZoom` from `deck-map.tsx`. Limits: site zoom 7–15, `MAX_PITCH` 60. The camera centre is clamped to `MAX_BOUNDS` in `onViewStateChange`.

## Layer Order

```ts
stackLayers({ masks, base, data, overlay, waterMaskId }) // water-mask.ts, called in deck-map.tsx
```

Bottom to top:

1. **Masks** — the basemap's water as mask layers (draw nothing themselves)
2. **Base** — `water-surface`, `sea-floor` (when the tile set has depths), `terrain`, then the draped basemap (`basemap-land`, `basemap-water`)
3. **Data** — whatever the feature map's `layers` function returns, in array order, clipped to the water
4. **Place names** — `place-labels-water` / `place-labels-land` text layers (see below)
5. **Overlay** — the feature map's `overlayLayers` (reticule, outlines): not clipped, above everything

`DrifterMap` returns (bottom → top): background tracks (only with `showAllLines`), `drifter-tails`, the highlighted tracks (dashed way ahead, solid way travelled), `track-starts` dots, then `drifters`; its reticule goes in `overlayLayers`. `PathwaysMap` returns `pathways`, `pathway-starts` and `pathway-heads`, and nothing until the reader points at the map.

The ocean explorers: `FieldMap` (`field-map.tsx`; heatwaves, surface, hypoxia, bloom) gives the gridded field as data and the region outline as overlay. `CurrentsMap` (`currents-map.tsx`) gives the speed field, the particles (`ParticleLayer`) and the reduce-motion arrows as data. Both pass `bathymetry="off"` and `placeLabels={false}`. `SectionMap` (`app/interactive/ocean/sections/`) has no field: its section lines cross land, so they are overlay, and it keeps the sea floor and the place names. None of them makes its own water mask: `DeckMap` clips whatever is in `layers`.

## Place Names (`components/map/deck/place-labels.ts`)

- Data: `public/data/places.json`, a GeoJSON FeatureCollection built by `pnpm run places:build` (`scripts/places/build-places.ts`) from the hand-kept list `scripts/places/curation.ts`. To add or move a label, edit `curation.ts` and rebuild; the build fails if a label would sit on land (basemap coastline). Do not edit the JSON by hand. Indigenous names are not included (specs README, "Decisions").
- Each place has a `rank`: 1 is always shown, 2–5 appear at deck.gl zooms 7.6 / 9 / 10.3 / 11.6 (`RANK_MIN_ZOOM`), 0 is search-only. Land names (`kind` `land` / `city`, upright, land-toned) fade out past zoom 11.
- `selectLabels(places, zoom)` picks what to draw: ranks visible at that zoom, minus any label that would overlap a more important one. Labels lie flat on the ground at a fixed pixel size, so overlap depends on zoom only — the selection does not change while panning or rotating. `CollisionFilterExtension` is deliberately not used (it tests anchor points only and re-decides every frame).
- `placeLabelLayers()` returns one `TextLayer` for the water names and one for the land names (`place-labels-water`, `place-labels-land`), plus one per rank that is mid-fade (`place-labels-water-3`), which fades through the layer's `opacity`. `DeckMap` memoizes them on camera and theme, so playback on a still map costs nothing. SDF font, italic serif for water (`fontWeight: "italic 400"` — the text layer has no font-style prop), letter-spacing typed as hair spaces (`labelText`). `pickable: false`, `depthCompare: "always"`.
- `DeckMap` loads the file after first render (`usePlaceLabels`), draws the labels by default and shows the "Place names" button; the reader's choice is kept in `sessionStorage` (`map:place-names`, same mechanism as the sea-floor button: `session-choice.ts`). Pass `placeLabels={false}` for maps where they clash — `FieldMap` does, because a colour field leaves no water tone to letter on.
- Colours: `placeLabelColors(isDark)`; contrast against the water is about 3:1 by design (tested). Theme changes reach the glyphs through `updateTriggers.getColor`.
- Camera links: `DeckMap` reads `?lat=&lng=&zoom=` (zoom in the site scale) for its initial view and flies there if the query changes while mounted (`linkedView`). Search results for places are such links (`scripts/search/sources.ts`). Pages that keep their own camera in the URL (`mapCamera("c")` in `lib/url-state.ts`: the forecast, hypoxia, cross-sections, currents and bloom explorers) drop `lat`/`lng`/`zoom` from the address once they have recorded theirs, so a reload returns to where the reader left the map and not to where the link pointed.
- Links to the forecast page: its variable, depth, region, camera and pins are in the address (`forecast/url-state.ts`). Build such links with `formatSearch(FORECAST_URL_STATE, …)`, never by hand; the forecast movies' "View more" does (`components/forecast-movie/explorer-link.ts`).

## Tide and wind on the forecast pages

`useTideAndWind` (`ocean/_shared/`) gives the sea level and wind at the forecast's moorings (`moorings.json`), or null when the forecast was published without them: show neither then. Sea level goes on the time control (`TimelineStrip`'s `values`, or `SliderTide` above a slider) with `TideLine` to say it in words. Wind (`wind` on `FieldMap`, `DrifterMap` and `PathwaysMap`) is only for what is at the surface.

## Tile sets (`tiles/`)

- Both tile sets the maps load (terrain and basemap) are built by code in `tiles/` and published to their own GitHub Pages repositories (`terrain-tiles`, `openmap-tiles-demo`) by `tiles/publish.sh`, which force-pushes a single history-less commit. Those repositories hold no code. Each Pages site is capped at 1 GB. See `tiles/README.md`.
- The terrain tile set is version 3: `{z}/{x}/{y}.bin` files in the `hq16` encoding (`components/map/deck/hq16.ts`), named by its `manifest.json` (`tileTemplate` in `terrain-manifest.ts`). A failed manifest request is retried; if it never arrives the map reads the default address, which ends in `.bin` (`encodingOf`), up to zoom 11, so it never falls back to PNGs that no longer exist. Zoom 12 covers all land, zoom 13 the US side where it adds most within the 1 GB budget. Inland tiles refine as far as the manifest has them (`LAND_RULES`); the sea floor to zoom 12 (`FLOOR_RULES`). The paragraphs below about Terrarium PNGs and a max zoom of 11 describe the first tile set.

## Terrain (`components/map/deck/terrain.ts`)

- Elevation is **Terrarium-encoded PNG tiles**. Default source: the project's own bare-earth tiles, `https://xanderfehsenfeld.github.io/terrain-tiles/{z}/{x}/{y}.png` (max zoom 11; a 404 is treated as open water).
- `NEXT_PUBLIC_TERRAIN_TILES_URL` overrides the URL template; the special value `"aws"` switches to the public AWS Terrain Tiles (max zoom 14, land smoothed on tiles at zoom ≤ 10 to hide SRTM noise). This is the only env var the map code reads. The chosen source is exported as `ELEVATION_SOURCE` and also drives the terrain credit in `components/map/attribution.tsx`.
- `ELEVATION_DECODER` is the Terrarium decoder multiplied by `TERRAIN_EXAGGERATION` (2).
- The `TerrainLayer` gets `fetch: terrainFetch`. For `propName === "elevationData"` it runs `loadClampedElevation`; anything else goes to deck's default fetch. `loadClampedElevation`:
  1. decodes the tile and removes single-pixel spikes (`despike`, >30 m from the 3×3 median),
  2. optionally smooths land (`smoothLand`, AWS source only),
  3. **clamps every pixel below `SEA_LEVEL_CLAMP_M` (3 m) to `WATER_LEVEL_M` (−2 m)**,
  4. re-encodes as an uncompressed BMP and meshes it with `TerrainLoader` on the main thread (`worker: false`),
  5. adds per-vertex normals from the height raster (`addRasterNormals`) so shading has no tile seams.
- Why clamp: the water surface becomes flat and sits just below z = 0, where drifters and tracks are drawn; land rises above z = 0 and hides them through the depth buffer, so data never draws over land. The 3 m threshold (not 0) keeps tidal mudflats such as Willapa Bay as water.
- In `deck-map.tsx` the layer uses `operation: "terrain+draw"`, `color` = the basemap `background` colour, `meshMaxError: 3`, `strategy: "no-overlap"`, `extent` = `MAX_BOUNDS`. It **must stay `pickable: true`** — otherwise draped-layer picking logs "Picked non-existent layer" on every hover.
- Hillshading is a `LightingEffect` (ambient + one directional "sun"), with separate `LIGHTING.light` / `LIGHTING.dark` presets.

### Relief close up, the sea floor, and fields on it

- **Exaggeration fades with zoom.** The mesh is built at `TERRAIN_EXAGGERATION` (2) and drawn scaled by `reliefForZoom(zoom)`: 1 in a regional view, down to 0.5 (true height) from deck.gl zoom 12, in steps of 0.05. At 2x, ground cut by many small ravines (the Willapa Hills) looked like spikes or trees close up. The land mesh's normals are scaled to match in its vertex shader; do not rely on deck.gl's own handling of a non-uniform `getScale`, which turns normals the wrong way.
- **The sea floor is meant to be seen** (`bathymetry.ts`): `WATER_TINT.on` lets most of the floor through (pale shallows, darker basins), and `FLOOR_SHADING_BOOST` steepens its slopes for shading only. `subtle` is the quieter variant.
- **A field of bottom values is drawn on the floor.** `DeckMap`'s `floorField` (set by `FieldMap` with `surface="sea-floor"`) hands the field to the sea-floor `TerrainTilesLayer`, whose tiles (`FieldFloorMeshLayer`) colour themselves with the field layer's own shader code (`FIELD_GLSL`, `FieldTextures` in `field-layer.ts`) and shade it by the floor's slopes at part strength. The same field is also drawn flat underneath, without depth writes, so it shows where a floor tile is missing or loading; with the floor switched off (or a tile set without bathymetry) it is an ordinary flat field on the water.
- **West of the tile set is sea.** The sea mask and the flat water reach far west of the tiles' bounds, so a wide map shows ocean there rather than uncut terrain.

## Cross-section (`curtain-layer.ts`, `section-overlay.tsx`)

`FieldMap`'s `section` shows a line that the reader draws and the water under it, instead of the field. `lib/ocean/draw-section.ts` lays it out and samples it; `useSection` (`ocean/forecast/`) loads its frames; `SectionPlot` draws the same arrays as a chart in the dock.

- `curtainLayer` hangs at the map's own sea floor: the same `depthZ`, zoom relief and `depthScale`. Anything that marks a depth on it must use all three (`at` in `section-overlay.tsx`). `depthScaleOf` picks the scale from the line's length and depth. Labels give true depths.
- It draws without a depth test, over land that would hide it, so its stretches are sorted from the back by the camera's bearing (`curtainOrder`).
- The camera turns to face the line once, when it is placed. Dragging a corner moves nothing.
- An attribute must not have the name of a prop: deck.gl takes that for its old way of passing attributes and logs an error each frame.
- An attribute's `update` must read the props of the layer it is called on (`this` in a `function`), not of the one whose `initializeState` added it: deck.gl makes a new layer for each render, and the first one's props never change.

## Basemap (`components/map/deck/basemap.ts`)

- `basemapLayers(isDark, zoom)` returns two `MVTLayer`s reading the OpenMapTiles TileJSON at `https://xanderfehsenfeld.github.io/openmap-tiles-demo/metadata.json` (tile zoom 6–13):
  - `basemap-land` — source layers `park`, `landuse`, `landcover`; fill chosen per feature by `landFill()` (wood / park landcover only from zoom 10)
  - `basemap-water` — source layers `water`, `waterway`
- Both carry `extensions: [new TerrainExtension()]` (`_TerrainExtension` from `@deck.gl/extensions`), which drapes them over the terrain mesh. They are `pickable: false`.
- Colours come from the `LIGHT` and `DARK` palettes (RGBA tuples, same values as the old "Alidade Smooth" styles). `basemapColors(isDark)` exposes them; the terrain mesh uses `background`.
- `DeckMap` memoizes the basemap on `[isDark, viewState.zoom >= 10]`, and the layers pass `updateTriggers` for the same inputs. When adding a palette colour, add it to **both** palettes and to the relevant `updateTriggers`.

## Depth: `SEA_LEVEL_OVERLAY` and the Reticule

- `SEA_LEVEL_OVERLAY = { depthWriteEnabled: false }` (exported from `deck-map.tsx`). Pass it as `parameters` on **every layer drawn at sea level** (drifters, tracks, pathways). These layers all have the same depth, so if they wrote to the depth buffer their overlaps would z-fight and flicker. They still depth-_test_, so land hides them, but overlaps follow the fixed draw order.
- The reticule (`components/map/deck/reticule.ts`) uses `ON_TOP = { depthCompare: "always", depthWriteEnabled: false }`: it is UI, not terrain-anchored data, so it draws over everything, including land.
- `reticuleAt(viewport, x, y)` converts a screen point into a `ReticuleState`; its on-screen radius is `reticuleRadiusPx()` from `components/map/map-utils.ts` (20% of the map's shorter side, min 50 px) converted to a ground radius, so it stays correct when tilted. `reticuleLayers()` draws a circle, crosshair and ground-flat labels (`billboard: false`, sized in metres). `pointsInReticule()` returns the indices of points inside it.

## How drifters look

- **Colours and widths** are all in `drifter-style.ts` (no deck.gl, so pages can draw legends from it). Blue for every drifter; coral (light) or green (dark) for what the reader picked. Lines have no outline: it made them garish. `lineStyle(count)`: a few lines are 4 px and solid, many are thinner and see-through. `DRIFT_RAMP` (violet to amber) is time since the drift start; it is the same in both themes.
- Drifters are flat circles with a rim in a darker shade of their own colour (`rimColor`), without shadows: spheres and shadows on the sea floor were tried and made the map too busy.
- **Tails** (`tailData`) are the last 3 hours of every drifter, rebuilt for each frame.
- **Pathways** are coloured per pixel by `driftPathLayer`, a `TripsLayer` that reuses the `trailLength` uniform for the drift's duration.

## Drifter Data Buffers (`drifter-map.tsx`)

`useDrifterBuffers(tracks)` derives its typed arrays from the `TrackBuffer` **once**, memoized on `tracks`:

- `frames[f]` — `Float32Array` of `[lng, lat, …]` for every drifter at frame `f`
- `tracks` — the `TrackBuffer`'s own `positions`, drifter-major: each drifter's whole track is contiguous; `startIndices` marks where each begins
- `distances` — cumulative metres along each track (`cumulativeMeters`), used by the ants layer
- `track(id)` — `subarray` views of one drifter's path and distances

The `drifters` `ScatterplotLayer` uses deck.gl's binary data form, `data: { length, attributes: { getPosition: { value: frames[frame], size: 2 } } }`. Playback only swaps which `Float32Array` is passed; no objects are rebuilt per frame. Background tracks use the same form with `getPath` / `getTimestamps` attributes and `_pathType: "open"`. Colours are accessor functions keyed on `index`, with `updateTriggers` of `[selected, hovered?.id, isDark]`.

The drifter id is its index in the forecast's track list (`0 … drifterCount - 1`). `onLoadData` fires once `drifterCount > 0`.

## Playback (`app/interactive/drifters/usePlayback.ts`)

`usePlayback(playbackSpeed, maxSliderValue, speedMultiplier = 1)` returns `[sliderValue, setSliderValue]`. While `playbackSpeed !== 0` a `requestAnimationFrame` loop computes the frame from elapsed wall-clock time:

```ts
const BASE_FRAME_MS = 50
const frameLength = BASE_FRAME_MS / (playbackSpeed * speedMultiplier)
frame = (Math.floor(elapsed / frameLength) + initialFrame) % maxSliderValue
```

The effect depends only on `playbackSpeed` and cancels the rAF on cleanup. The Puget Sound page passes `speedMultiplier={4}` to `DrifterTracks` (the Willapa and custom pages use the default); playback speeds 0 / 1 / 2 come from `components/map/time-controls.tsx` (`ToggleGroup` + `Slider` from `components/ui/`). The feature component owns `sliderValue` and passes it to the map as `frame`, plus `isPlaying={playbackSpeed !== 0}`.

## Animation

- **Marching ants** (`components/map/deck/ants-layer.ts`): `AntsPathLayer` subclasses `TripsLayer` and injects a `fs:DECKGL_FILTER_COLOR` snippet that discards fragments to make a repeating dash. It feeds cumulative distance in metres as `getTimestamps` and reuses TripsLayer's uniforms: `currentTime` → dash offset, `trailLength` → dash period. Use the `antsLayer({ dashOffset, dashPeriod, ...pathProps })` factory. The period is `(ANTS_DASH_PX + ANTS_GAP_PX) * metersPerPixel(zoom, latitude)`, so dashes stay 6 px / 5 px on screen at any zoom.
- `DrifterMap` draws the way ahead of a highlighted drifter with them. They march only when `!isPlaying && siteZoom > ANTS_MIN_ZOOM` (11), and then the background tracks are dashed too. The offset is driven by `useAnimationSeconds(active)` (`components/map/deck/use-animation-seconds.ts`), a rAF hook that stops re-rendering while inactive.
- **Pathways** (`pathways-map.tsx`): `driftPathLayer` and timestamps in frames; `currentTime` is a `progress` state advanced by a rAF loop at `FRAMES_PER_SECOND` (150). Hovering (or tapping) picks up to `MAX_TRAILS` (200) drifters within the ring (`pathwaysRadiusPx`), and always at least the `MIN_TRAILS` (5) nearest, using the spatial helpers in `app/interactive/drifters/_pathways/trailIndex.ts`; progress is reported to the page through `onSelectionChange`, throttled to `REPORT_INTERVAL_MS`.
- Always cancel rAF loops in effect cleanup. Keep per-frame work to changing props on existing layers — memoize layer **data** (`useMemo`), not the layer instances.

## 2D / 3D

`is3D` is `pitch > 2 || |bearing| > 1`. The top-left button toggles between `pitch: 0` and `DEFAULT_3D_PITCH` (resetting bearing to 0) with a 600 ms `FlyToInterpolator` transition. The lat/lng scale axes (`components/map/map-scale.tsx`, d3 axes fed by `MapBounds`) are only meaningful looking straight down, so `getAxisBounds` returns `null` in 3D and `MapScale` then hides the axes (keeping an empty row for the horizontal one so the map does not jump).

## Theme

`DeckMap` reads `resolvedTheme` from `useTheme()` (not `theme`, which can be `"system"`) and derives `isDark`. It is passed to feature maps through the `layers` render context — do not call `useTheme()` again for layer colours. deck.gl layers do not see CSS, so every colour needs a light and a dark value and any accessor that depends on `isDark` must list it in `updateTriggers`.

## Picking, Hover and Click

- **Hover never sticks.** It may change what is shown, but when the pointer leaves, the view goes back to what was last clicked. Keep the hovered and the selected thing in separate state and show `hovered ?? selected`.
- `pickingRadius` is 2. Only layers with `pickable: true` report hits: `terrain` and `drifters`.
- Identify hits with `info.layer?.id === "drifters" && info.index >= 0`; `info.index` is the drifter id.
- deck's `isHovering` is always true over the pickable terrain, so say what the pointer is over from your own state: `hoverTarget={hovered ? "clickable" : "none"}`. `DeckMap` is the one place the cursor is decided.
- `DrifterMap`: hovering a drifter sets `hovered` (tooltip + faint track); hovering anywhere moves the reticule; clicking a drifter selects it; clicking elsewhere selects every drifter inside the reticule. The reticule is hidden while `isInteracting`.
- `PathwaysMap` does no layer picking — it unprojects the cursor with `info.viewport.unproject` and queries the trail index.

## HTML Overlays and z-index

Everything inside the map container (`#map`, `data-testid="deck-map"`, `relative z-10`) is absolutely positioned over the canvas:

| Element                            | z-index | Where                                                                                                    |
| ---------------------------------- | ------- | -------------------------------------------------------------------------------------------------------- |
| Land panels (`LandOverlay`)        | `z-10`  | `components/map/deck/land/land-overlay.tsx`: legend, switches and charts, on the land when there is room |
| Fullscreen / 2D-3D / theme buttons | `z-20`  | `deck-map.tsx`                                                                                           |
| Attribution + `controls` panel     | `z-20`  | bottom of `deck-map.tsx`                                                                                 |
| `Tooltip`                          | `600`   | `components/ui/tooltip.tsx`, passed via `overlay`                                                        |

Controls inside the map should call `e.stopPropagation()` on `onPointerMove` so slider drags do not pan the map (see `time-controls.tsx`). In fullscreen the scale axes are portalled into the map container (`FullscreenMapScale`) and the theme toggle appears.

## Land panels (`components/map/deck/land/`)

The data is only ever in the sea, so the land is free space. Things that go with a map but are not its main controls (legend, secondary switches, small charts, a status box) are given to `DeckMap` as `landPanels` and it puts them on the land. The time controls stay in `controls`, docked at the bottom.

- `LandPanel`: `{ id, content, home?, size?, narrow? }`, in order of importance. `home: "map"` (default) is a card at the top left of the map when there is no land for it; `home: <element>` is a place on the page (usually in the panel under the map: `<div ref={setHome} />`), where the content is drawn without a card through a portal, and then `size` gives its width and a first guess of its height on the land. `narrow` is a second, smaller width the content can also be drawn at.
- `FieldMap` and `CurrentsMap` turn their `legend` prop into the first land panel (with `narrow: 184`), so every explorer's legend is one; `SectionMap` does the same with the section chooser. `MapLegend` leaves its own card off inside a panel (`InLandPanelCard`, `land/in-card.ts`).
- Finding land (`occupancy.ts`): when the camera has been still for 180 ms, the basemap's sea and river polygons for the view (`holdsData`) (`waterFeaturesIn` in `water-mask.ts`, the masks' own tile cache) are drawn with the 2D canvas into a flat, north-up picture of everything in view (`rasterizeWater`, one pixel per 6 px of map). Then each 8 px cell of the map is looked up in it: the ground seen at the cell's corners (`viewport.unproject` at sea level) says which part of the picture the cell covers (`sampleWater`). The sea is at sea level, so this is right for a tilted or turned map too; about 30–50 ms a time. Taken cells: sea, the map's edges, and every element marked `data-land-avoid` (the button column, the bottom dock, the fullscreen theme button). Lakes and ponds count as land: the model has no data there (it does run up the Columbia and the Fraser, so rivers do not). Put `data-land-avoid` on any new control inside the map.
- Placing (`place.ts`, pure, unit-tested): by `priority` (1 legend, 2 the reader's pins, 3 a summary of what is shown, 4 the About card, 5 extra charts), then the order given. Panels make a column down from the map's top right corner, right edges in line and one gap apart; one with no room there starts a second column to its left. Spots one cell clear of the shore are preferred. A panel is tried as it is, at its `narrow` width, and then each of those shrunk to 85% (a CSS scale). When the same panels can all stay where they were they do, unless a new arrangement fits more or is clearly neater.
- Values that belong to places are not a panel: give them to `FieldMap` as `regions` (`region-labels.tsx`), labels at their places on the map, with an outline on the water for a region that is all the water in its box. A panel's size must not depend on the time shown, or the column moves during playback.
- The area past the edge of the basemap's tiles counts as free: there is no map and no data there.
- **A map that fills the window** (`ExplorerLayout` with `about`, which sets `MapFrameContext`; every explorer and drifter page but the observations viewer): there is no page beside the map, so a panel with no room, or closed with its ×, is a chip above the time dock (`panel-chips.tsx`; `closed-panels.ts` remembers for the session). A chip opens its card over the map. Panels there need `title`, `priority` and `size`, are 300 px wide, and cover at most `LAND_BUDGET` of the free land. The page's text is in `AboutDrawer`. Below 768 px it is an ordinary stacked page.
- While the camera moves the panels stay put, faded and without pointer events, and glide to their new spots when it rests. Everything is at home when the map is narrower than 340 px or the reader has switched the "Panels on the land" button off (`map:land-panels` in `sessionStorage`).
- Look: `.land-surface` in `globals.css`: half-transparent on the land, an ordinary card on hover, focus or at home.
- Inside a panel, restyle for the land with `in-data-[placement=land]:` (e.g. smaller headings). A panel's content should keep a steady size: text that changes length re-measures the panel.
- `?landdebug` in the address draws the grid (sea blue, other taken cells red) and logs how long each placement took.

## Adding a New Layer

1. Build it inside the feature map's `layers` function (or a `fooLayers(state, isDark)` helper next to `reticule.ts`), returning deck.gl layer instances with stable, unique `id`s.
2. Put it at the right place in the returned array — later entries draw on top.
3. If it sits at sea level, add `parameters: SEA_LEVEL_OVERLAY`. If it is UI that must show over land, use the reticule's `ON_TOP` settings. To drape polygons on the terrain, add `extensions: [new TerrainExtension()]` like the basemap.
4. Take colours from `isDark` in the render context and list every changing input in `updateTriggers`.
5. For large or per-frame data, pass typed arrays through `data.attributes` and memoize them outside the `layers` function.
6. Set `pickable: true` only if you handle it in `onHover` / `onClick`, and match on `info.layer?.id`.
7. For a custom shader effect, subclass an existing layer and use `shaders.inject` as `ants-layer.ts` does.
