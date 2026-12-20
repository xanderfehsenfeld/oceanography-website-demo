# Map layers: design

## Target layer order

`DeckMap` (`components/map/deck/deck-map.tsx`) owns the order. Pages keep passing
their layers through the `layers` prop and get the rest for free.

```
1. terrain            TerrainLayer, "terrain+draw"         (as today; with sea floor, Part 6)
2. basemap-land       MVT park/landuse/landcover, draped   (as today)
3. basemap-water      MVT water/waterway, draped           (as today; replaced by 3b when bathymetry is on)
3b. water surface     semi-transparent plane at sea level  (new, Part 6)
4. data layers        page's `layers` prop                 (now clipped to water)
5. coastline          thin stroke along the water edge     (new)
6. place labels       TextLayer, collision-filtered        (new)
7. on-top layers      reticule and its labels              (as today)
```

Today the reticule comes in through `extraLayers` with its own
`depthCompare: "always"` settings. To keep it above labels, `DeckMap` needs a second
slot. Proposed prop change:

```ts
layers?: (ctx: DeckMapRenderContext) => LayersList        // data, clipped to water
overlayLayers?: (ctx: DeckMapRenderContext) => LayersList // drawn last, not clipped
```

`drifter-map.tsx` moves its reticule layers into `overlayLayers`.

## Part 1: land above data

### Recommended: clip data layers to the water polygons

Use deck.gl's `MaskExtension` (`@deck.gl/extensions`, already a dependency).

- The mask already exists: `components/map/deck/water-mask.ts` (`waterMaskLayer`),
  added with the ocean explorers and used by `field-map.tsx` to keep fields off the
  land. It loads the basemap's water polygons as longitude/latitude GeoJSON, because
  an `MVTLayer` with `operation: "mask"` comes out empty. Move its use from
  `field-map.tsx` into `DeckMap` so every page gets it.
- `DeckMap` adds `new MaskExtension()` and `maskId: "water-mask"` to every layer
  returned by the `layers` prop (clone with `layer.clone({ extensions, maskId })`),
  so pages do not opt in.
- For point layers set `maskByInstance: false` so a dot straddling the coast is cut
  per pixel (criterion 1.3).
- Picking is unaffected for marks in water (criterion 1.4).

Why this over the alternatives:

| Option | Result |
| --- | --- |
| **Mask to water polygons (recommended)** | Uses the coastline the viewer sees. No new tiles. Independent of terrain height, so the +3 m mudflat clamp can stay. Works in 2D and 3D. |
| Draw land polygons above the data | The tile set has no land layer, only `water`; needs OSM land-polygon tiles added to `openmap-tiles-demo`, and the polygons must be draped on terrain and would cover hillshading unless re-lit. |
| Lower the +3 m clamp in `terrain.ts` | Hides drifters on the Willapa mudflats, which is the bug the clamp fixed. Elevation tiles stop at zoom 11, so the coast stays blocky when zoomed in. |

Things to verify in a spike before committing (half a day):

1. `MaskExtension` with an `MVTLayer` as the mask source. If tiled masks do not
   work, fall back to a single pre-built water polygon file for the model domain
   (GeoJSON, simplified per zoom bucket) as a `GeoJsonLayer` mask.
2. `MaskExtension` together with `_TerrainExtension` and a pitched camera. The mask
   is rendered top-down; check that it stays aligned in 3D.
3. Mask texture resolution at high zoom. The mask is rasterised to a texture; check
   the coast is not visibly stair-stepped at zoom 13+. If it is, the coastline
   stroke below hides up to about 1.5 px of it.
4. Cost with `TripsLayer` (pathways) and the "ants" layer (`ants-layer.ts`).

Keep the terrain depth occlusion as it is. It still correctly hides data behind
hills in 3D; the mask handles low ground.

### Coastline stroke

A 1 px line along the water polygon edge, in a tone between land and water, drawn
after the data. It covers sub-pixel mismatch between the mask and the basemap fill
and gives the coast a crisp edge under coloured fields. Implementation: a third
`MVTLayer` over `water` with `filled: false, stroked: true`, draped. Colours added to
`BasemapColors` in `basemap.ts` for both themes.

### Files

- `components/map/deck/deck-map.tsx`: layer order, `overlayLayers` prop, mask wiring.
- `components/map/deck/basemap.ts`: `waterMaskLayer()`, `coastlineLayer()`, colours.
- `components/map/deck/drifter-map.tsx`, `pathways-map.tsx`: move reticule to
  `overlayLayers`; no other change expected.
- `components/map/__tests__/`: unit test that `DeckMap` wraps data layers with the
  mask and leaves overlay layers alone.

## Part 2: named water bodies

### Data: one curated file

No single source has everything, and none has the informal basin names. Build one
small file and keep it in the repo.

`public/data/places.json` (GeoJSON FeatureCollection):

```jsonc
{
  "type": "Feature",
  "id": "hood-canal",
  "properties": {
    "name": "Hood Canal",
    "kind": "canal",            // strait | sound | canal | inlet | passage | basin | bay | harbor | river-mouth
    "rank": 2,                  // 1 = always, 2 = zoom ≥ 8, 3 = zoom ≥ 9.5, 4 = zoom ≥ 11
    "label": [-122.95, 47.62],  // anchor point, in water
    "angle": 55,                // degrees, for features labelled along their axis; omit for upright
    "view": { "lat": 47.6, "lng": -122.95, "zoom": 9.5 },
    "aliases": ["Hoods Canal"],
    "source": "gnis:1505594"
  },
  "geometry": { "type": "Polygon", "coordinates": [] }   // extent, simplified; optional
}
```

### Sources to draw from

| Source | Licence | Use |
| --- | --- | --- |
| USGS GNIS (Domestic Names: Bay, Channel, Gut, Sea features) | Public domain | Names and points, US side. Authoritative spelling. |
| BC Geographical Names / Canadian Geographical Names Database | Open Government Licence (BC / Canada) | Names and points, Canadian side. |
| Marine Regions gazetteer (marineregions.org) | CC-BY 4.0 | Polygons for the larger bodies (Salish Sea, Strait of Georgia, Juan de Fuca, Puget Sound). |
| Natural Earth 10m `geography_marine_polys` | Public domain | Coarse polygons and label ranks for the largest features. |
| OpenStreetMap `natural=bay`, `natural=strait` | ODbL (attribution, share-alike on the derived database) | Extents for smaller inlets and passages where nothing else has a polygon. Already attributed for the basemap. |
| Salish Sea Atlas (Western Washington University) | Check terms | Cross-check of names and basin boundaries. |
| WA Dept. of Ecology / PSEMP basin boundaries | Check terms | Main Basin, Whidbey Basin, South Sound, Hood Canal as oceanographic basins. |
| Hand-drawn | Ours | Anything informal or missing. |

Licence note to settle before using OSM extents: ODbL share-alike applies to the
derived database. A small public GeoJSON in an open repo with attribution satisfies
it, but record the decision in the file header.

### Build script

`pipeline/places/build_places.py` (Python, `uv`, alongside `oceanpipe`):

1. Reads `pipeline/places/places.csv`, the hand-maintained list: id, name, kind,
   rank, source id, optional label point and angle overrides.
2. Fetches each feature's geometry from its source, clips to the model domain,
   simplifies to about 200 m tolerance.
3. Computes the label point (pole of inaccessibility) and, for long features, the
   axis angle from the polygon's oriented bounding box, unless overridden.
4. Checks every label point lies in basemap water.
5. Writes `public/data/places.json` and a list for the search index.

The CSV is the source of truth for what appears and at which rank. Tuning labels is
editing a CSV row and re-running the script.

### Rendering

`components/map/deck/place-labels.ts`, exporting `placeLabelLayers(ctx, places, options)`:

- `TextLayer` with `CollisionFilterExtension` (`@deck.gl/extensions`):
  `getCollisionPriority = -rank`, `collisionTestProps: { sizeScale: 2 }` for padding.
- `getAngle` from `angle`; `getSize` by rank (about 13 px for rank 1 down to 11 px);
  `characterSet: "auto"`; `fontSettings: { sdf: true }` so a soft halo in the water
  colour keeps text readable over fields; `getColor` from two new
  `BasemapColors` entries (`placeLabel`, `placeHalo`).
- Italic serif or the site's display face with letter spacing
  (`fontFamily`, `fontStyle`), upper-case for rank 1 only. Final choice follows the
  design-system refresh.
- Filter by zoom in `getFilterValue`/`DataFilterExtension` or by slicing the data
  per zoom bucket in a `useMemo`; bucketed slicing is simpler and enough for under
  200 features.
- `pickable: false` by default (criterion 2.5). In "places" mode: `pickable: true`,
  plus a `GeoJsonLayer` drawing the hovered feature's extent as a thin outline with a
  very light fill.
- Straight rotated labels first. Text following a curve (for the bend in Hood Canal
  or Juan de Fuca) is a later refinement: split the name over two or three anchor
  points along the centreline.

`DeckMap` gets `showPlaces?: boolean` (default true) and a small toggle button next
to the existing fullscreen / 2D-3D / theme buttons (`deck-map.tsx`, around the
inline button block). State kept in `sessionStorage`.

Loading: SWR key `["places"]` in `providers/swr/index.tsx`, fetched after the first
frame.

### Fly-to and search

- Export `flyToPlace(id)` from `DeckMap` via the existing view-state transition code
  (`FlyToInterpolator` is already used there).
- Read `?place=<id>` on map pages on mount.
- The build script's search list gives `site-search` one entry per place:
  title, kind, aliases, and a link `/interactive/drifters/pugetsound?place=hood-canal`
  (default target page chosen per region).

### Later: regions for charts

PR #102's area averages use rough lat/lon boxes. Once `places.json` exists, the
pipeline can average over these polygons instead. Not part of this spec; raise it
with whoever owns PR #102.

## Part 3: detail at maximum zoom

### Find out what is pixelated first

Two different things can look blocky, and the fix differs. On
`/interactive/drifters/pugetsound` at maximum zoom:

1. Set the camera flat (2D) and look at a coastline. If the water edge is blocky,
   the draped basemap texture is the cause.
2. Tilt the camera and look at hillsides. If relief is made of large flat facets or
   blurry blocks, terrain resolution is the cause.

Expect both. Record screenshots.

### Draped basemap resolution

`_TerrainExtension` paints draped layers into one texture per terrain tile. Terrain
tiles stop at zoom 11 (`ELEVATION_SOURCE.maxZoom`), so at zoom 14 one texture spans
8 × 8 screen-tiles' worth of ground. Options:

| Option | Notes |
| --- | --- |
| **A. Higher-zoom terrain tiles** (below) | Each cover texture then spans less ground, which sharpens the drape as a side effect. Fixes both problems at once. |
| B. Do not drape water and coastline | Draw the water edge as ordinary geometry at sea level (the water surface from Part 6, and the coastline stroke from Part 1) instead of as a draped texture. Vector edges are then sharp at any zoom, whatever the terrain resolution. Land-cover fills stay draped; their edges are soft anyway. |
| C. Larger cover textures | Check whether the extension exposes the cover texture size. It is experimental API (`_TerrainExtension`), so this may not be configurable. |

Recommend A and B together: B gives a sharp coast everywhere, including where
high-zoom terrain is not built.

### Higher-zoom terrain tiles

In the `terrain-tiles` repository (`build_terrain.py`), not this one.

- Build zooms 12 and 13 (about 38 m and 19 m per pixel at this latitude). Zoom 14
  (about 10 m) matches the US source but is four times the size of zoom 13 again;
  decide after seeing zoom 13 on screen.
- Size estimate, to be measured: the full bounds are about 240 × 230 tiles at zoom
  13, around 55,000 tiles before dropping all-water tiles. At today's 25–50 KB per
  tile that is 1.5–2.5 GB, over GitHub Pages' 1 GB site limit. Zoom 12 alone is
  about a quarter of that.
- So either:
  - **Focus areas only at zooms 12–13** (requirement 3.3), listed as bounding boxes
    in the build script, full bounds up to zoom 11. Likely a few hundred MB.
    `terrain.ts` needs to treat a 404 above zoom 11 as "use the parent tile", not as
    open water (`missingIsWater` currently means a missing tile is water; that rule
    must apply only up to the base zoom).
  - **Or move hosting** to the `liveocean-web` bucket or a single PMTiles archive
    read by range request, which removes the size limit and the many-small-files
    deploy. More change; worth it if full coverage is wanted (open question 6).
- 16-bit Terrarium precision is fine at these zooms.
- Smaller files: zoom 12–13 tiles over flat land compress well; consider WebP
  lossless if the loader path allows (the tile is decoded through
  `createImageBitmap` in `terrain.ts`, which accepts WebP).
- Set `ELEVATION_SOURCE.maxZoom` to the new maximum, and review `meshMaxError: 3` in
  `deck-map.tsx`: with 2× exaggeration it is 1.5 m of real height, fine for detail,
  but check triangle counts at zoom 13.
- If any region stays at zoom 11, cap the camera zoom there or accept the softer
  relief with a sharp coast from option B (requirement 3.4).

### Vector basemap

The basemap tiles stop at zoom 13 with OpenMapTiles simplification. Check whether
the coastline at zoom 13 is detailed enough at zoom 14; if it looks faceted,
regenerate the `openmap-tiles-demo` set to zoom 14 for the focus areas.

## Part 4: terrain spikes

### Diagnose

Collect the locations where spikes show (requirement 4.1), then for each, fetch the
tile and check which of these it is:

1. **Tile-edge pixels.** `despike()` loops from 1 to `width - 2`, so the border row
   and column of every tile are never checked. A bad pixel on a tile edge survives,
   and edges are where neighbouring tiles must agree. Likely.
2. **Spikes wider than one pixel or smaller than 30 m.** The 3 × 3 median test
   cannot catch a two-pixel spike, and ignores anything under 30 m; with 2×
   exaggeration a 25 m error is a 50 m needle.
3. **Tile seams.** Each tile is meshed on its own; without a shared border or skirt,
   neighbouring meshes can disagree by a few metres and leave a crack or wall. More
   visible when tiles are stretched past zoom 11.
4. **Shoreline cliffs.** Pixels below +3 m drop to −2 m, so a noisy shoreline
   alternates between the two and makes a row of small teeth, doubled by
   exaggeration.
5. **Source nodata.** Voids in 3DEP / MRDEM that reached the tiles as extreme values.

### Fix

In the tile build (`terrain-tiles`), so the browser does less:

- Fill nodata before tiling; clamp to a sane range.
- Despike on the mosaic, not per tile, with a 5 × 5 median and a slope-aware
  threshold, so tile edges and multi-pixel spikes are covered.
- Light smoothing on land at each zoom (a small Gaussian on the downsampled mosaic),
  which is what proper downsampling should do anyway: use an averaging resample, not
  nearest-neighbour, when building lower zooms.

In the browser (`terrain.ts`):

- Turn on `smoothLand` for our tiles: set `smoothMaxZoom` for the own-tiles source
  (it is `-1` today). Start with one pass at the highest zoom and two at lower zooms
  and compare; it is a land-only blur, so the coastline does not move.
- Smoothing per tile cannot see across tile edges, so it can create seams of its own.
  Either fetch with a one-pixel overlap, or smooth in the build instead and keep the
  browser step minimal. Prefer the build.
- Extend `despike` to edge pixels (clamp the window at borders).
- Skirts: deck.gl's `TerrainLayer` already passes a `skirtHeight` of twice
  `meshMaxError` to the loader for tiled terrain, and `terrain.ts` forwards those
  options. Check the skirts survive the custom load path and are tall enough once
  heights are exaggerated; raise them if cracks show.
- Soften the shoreline step: the drop from +3 m to −2 m becomes moot once Part 6
  replaces the clamp with real bathymetry and a water surface.
- Reconsider `TERRAIN_EXAGGERATION = 2` at high zoom: exaggeration that helps at
  regional zoom makes close-up terrain look spiky. Consider scaling it down as the
  camera zooms in (1× at maximum zoom).

Each browser-side step runs on the main thread per tile today (meshing is done with
`worker: false`). Keep the added cost under a few milliseconds per tile, or move the
pipeline to a worker.

## Part 5: own terrain data

- `terrain.ts`: the AWS branch of `ELEVATION_SOURCE` and `smoothMaxZoom: 10` exist
  only for that fallback. Either delete the branch, or guard it with
  `process.env.NODE_ENV !== "production"`.
- Check the Netlify site's environment variables for `NEXT_PUBLIC_TERRAIN_TILES_URL`
  and `NEXT_PUBLIC_MAPTILER_KEY`; remove both unless the first points at our tiles.
- Add a test that scans `components/map/deck/*.ts` constants (or the build output)
  for tile hosts and compares with an allow-list.
- Attribution (`components/map/attribution.tsx`) already reads
  `ELEVATION_SOURCE.attribution`; add the bathymetry sources from Part 6.

## Part 6: bathymetry under semi-transparent water

### Scene

```
terrain mesh, now including the sea floor     (lit, land colour above 0, sea-floor colour below)
draped land cover                             (as today; draped water fill removed)
water surface at z = 0                        (semi-transparent, depth-aware colour)   ← new
data layers at z = 0                          (drifters, tracks, fields; clipped to water)
coastline stroke, labels, reticule
```

### Data: land and sea floor in one elevation set

The tile build currently flattens water to −2 m and omits all-water tiles. Change it
to merge bathymetry below the shoreline:

| Source | Coverage | Resolution | Licence |
| --- | --- | --- | --- |
| NOAA NCEI Coastal Digital Elevation Models (CUDEM and the Puget Sound, Strait of Juan de Fuca, Port Townsend, Astoria DEMs) | US coast and inland waters; merged topography and bathymetry | 1/9 to 1/3 arc-second (3–10 m) | Public domain |
| NOAA NCEI Coastal Relief Model, vol. 8 | US Northwest shelf | 3 arc-second (~90 m) | Public domain |
| Canadian Hydrographic Service NONNA-10 / NONNA-100 | BC waters, Strait of Georgia | 10 m / 100 m | Open Government Licence – Canada |
| British Columbia 3 arc-second bathymetric DEM (NOAA NCEI) | BC coast | ~90 m | Public domain |
| GEBCO (latest grid) | Everything, as the fallback offshore | 15 arc-second (~450 m) | Public domain, attribution requested |
| LiveOcean model bathymetry (`h` on the model grid) | Model domain | 500 m – 3 km | Ask the model maintainers |

Verify each dataset's current name, coverage and licence when the work starts; this
list is from general knowledge, not checked for this spec.

Build steps (in `terrain-tiles`):

1. Mosaic the bathymetry sources, best resolution first, feathering the joins over a
   few kilometres so no step shows (requirement 6.11).
2. Take land from the existing 3DEP / MRDEM mosaic. Decide land versus water per
   pixel from the same water polygons the basemap uses (OSM), not from elevation, so
   tidal flats the basemap shows as water become shallow sea floor rather than land.
   This replaces the +3 m rule in `terrain.ts` (`SEA_LEVEL_CLAMP_M`).
3. Where water pixels have no bathymetry or a value at or above 0, set a small
   negative depth so the water surface always covers them.
4. Write Terrarium tiles as now (the encoding already handles negative heights).
   All-water tiles are now real tiles, so the tile count and size grow. Offshore
   needs little detail: build open-ocean tiles only to zoom 9 or 10 and let the map
   over-zoom them (GEBCO has no more detail to give).
5. Keep a variant or a flag so the old flat-water tiles can still be built for the
   "off" setting, or handle "off" in the browser by clamping as today (simpler).

Alternative that avoids touching land tiles: a second, bathymetry-only tile set and
a second `TerrainLayer` for the sea floor. More requests and a seam at the shore to
manage; use only if rebuilding the land tiles turns out to be a problem.

### Rendering

Sea floor:

- `terrain.ts`: stop clamping below-sea-level heights when bathymetry is on. Apply a
  separate depth exaggeration (requirement 6.7): for example heights below 0 scaled
  by a factor chosen on screen, possibly compressed (`-k·log(1 + d/d0)`) so shallow
  sills and deep basins both read. One function, applied before meshing.
- Colour: the terrain mesh is a single `color` today. Below sea level it needs a
  sea-floor colour; simplest is a small shader injection on the terrain mesh layer
  that picks the colour by world height, or a vertex colour written during meshing.
  The existing lighting (`LIGHTING` in `deck-map.tsx`) then shades the sea floor
  like the land.

Water surface:

- One flat layer at z = 0 covering the map bounds, clipped to the water polygons
  with the mask from Part 1 (or built from those polygons directly), drawn after the
  terrain. Because it is real geometry at sea level, its edge against rising land is
  resolved by the depth buffer, and the coastline stroke covers the join.
- Colour is today's `colors.water` per theme. Opacity depends on water depth, so the
  result is close to today's colour in deep water and slightly clearer in the
  shallows: `alpha = mix(alphaShallow, alphaDeep, 1 - exp(-depth / d0))`, for example
  0.55 to 0.92. This needs the depth at each pixel:
  - **Simple route:** bake it. Compute the tint from the elevation tile while
    building the mesh and store it per vertex of the sea-floor mesh; draw the water
    as a uniform semi-transparent plane on top. The depth cue then comes from the
    sea floor being darker where deep, seen through uniform water. Cheap, no extra
    passes, works in 2D and 3D. Start here.
  - **Later, if wanted:** read the scene depth behind the water in the fragment
    shader for true thickness-based absorption and a soft shore edge. More work with
    deck.gl's render passes; only if the simple route is not convincing.
- Depth settings: the water surface writes depth so that nothing below it can cover
  data (requirement 6.9); data layers keep `SEA_LEVEL_OVERLAY` (test against depth,
  do not write) and draw after the water with a small polygon offset or a few
  centimetres of height to avoid z-fighting with the surface.
- No waves, reflections or animation. The surface is calm on purpose.

Draped water: remove the draped `basemap-water` fill when bathymetry is on (the new
surface replaces it), keep `waterway` lines for rivers on land. Lakes and rivers on
land stay as draped fills; they have no bathymetry.

2D view: the same layers; from straight above the viewer sees the tinted, shaded sea
floor through the water (requirement 6.5). Check that the shading reads in 2D with
the current light direction.

Control and settings:

- `DeckMap` prop `bathymetry?: "on" | "subtle" | "off"`, default `"on"` on drifter and
  stations pages; pages that colour the water by a variable pass `"subtle"` or
  `"off"` (requirement 6.4). A toggle in the map controls, stored in
  `sessionStorage`.
- Colours and the opacity range go in `BasemapColors` (`basemap.ts`) for both
  themes, with the other map colours.

Depth readout (requirement 6.14): the elevation at the pointer can be read from the
terrain pick or sampled from the tile's height array already in memory.

### Tuning

Build a Storybook story or a hidden debug panel with sliders for water opacity
(shallow, deep), depth scale `d0`, depth exaggeration and sea-floor colour. Review in
both themes at regional zoom, Puget Sound zoom and maximum zoom, flat and tilted,
with drifters playing. Pick values, then remove or hide the panel.

### Interactions with the rest of this spec

- Part 1 (land above data) still applies and gets easier: the shoreline is defined by
  polygons in both the mask and the tile build, so they agree.
- Part 3 (detail): bathymetry adds tiles; settle hosting once for both.
- Part 4 (spikes): bathymetry sources have their own artefacts (survey track lines,
  seams). The same build-time despike and smoothing apply, with stronger smoothing
  underwater, since the effect is meant to be soft.
- Place labels sit above the water surface.

## Part 7: terrain loading performance

Measure first: record a Chrome performance trace of a cold load of
`/interactive/drifters/pugetsound` and of a zoom-in, and note the long tasks inside
`loadClampedElevation` (`terrain.ts`). Then, in order of expected payoff:

1. **Move tile processing off the main thread.** One long-lived module worker owned
   by `terrain.ts` (not the loaders.gl worker, whose start-up cost was the reason for
   `worker: false`): fetch, decode with `createImageBitmap` + `OffscreenCanvas`,
   despike, clamp, mesh (the Martini/Delatin code in `@loaders.gl/terrain` runs in a
   worker as plain JS), compute normals, and transfer the typed arrays back. The
   main thread only uploads buffers. This also removes the BMP re-encode, which
   exists only to hand pixels back to the loader.
2. **Coarser meshes away from the water.** `meshMaxError` per tile: small near the
   shore, large in the interior. The worker can decide from the tile itself: a tile
   with no water pixels and high mean elevation gets a larger error. Mountains then
   cost a fraction of the triangles.
3. **Fewer, lower-zoom tiles inland.** The tile build (Part 3) only has zooms 12–13
   near the shore, so inland the layer over-zooms zoom 11 tiles and does no new work
   when zooming in. Consider capping inland at zoom 9–10 in the same way.
4. **Do less per tile.** Cleanup that moves into the tile build (Part 4) no longer
   runs in the browser.
5. **Limit concurrency and cancel.** `maxRequests` on the terrain layer, and honour
   the `AbortSignal` through the whole worker pipeline so tiles that leave the view
   stop.
6. **Do not block data.** Drifter layers must not wait on terrain; check
   `onLoadData` / `isLoadingRender` in the feature components do not tie the first
   data frame to terrain tiles.
7. **Cache.** Keep the default tile cache; make sure tile URLs are stable so the
   HTTP cache works, and consider a larger `maxCacheSize` now that meshes are
   smaller.

## Risks

- **Mask + terrain + pitch** is the main unknown; the spike above decides between
  the tiled mask and a pre-built polygon file.
- **Label taste.** Easy to overdo. Start with rank 1–2 only, review on real pages
  with drifters playing, then add ranks 3–4.
- **Font loading in SDF mode** can show a flash of missing glyphs; wait for
  `document.fonts.ready` before creating the layer.
- **Tile hosting size.** Zooms 12–13 and all-water tiles together can exceed GitHub
  Pages' limit; decide focus areas versus a new host early (Parts 3 and 6).
- **Bathymetry licences and joins.** Several sources with different datums and
  resolutions; vertical datum differences (MLLW versus NAVD88 versus mean sea level)
  are a metre or two and show only at the shoreline, where the polygon rule decides
  land versus water anyway.
- **Transparency and draw order** with draped layers, the mask and data layers is
  the main rendering risk in Part 6; prototype the water surface on one page before
  rebuilding tiles (a constant-depth fake sea floor is enough to test it).
- **Subtlety.** The effect can easily compete with data; the tuning step and the
  per-page `bathymetry` setting are there to prevent that.

## Verification

- Unit: mask wiring in `DeckMap`; label bucketing by zoom; `places.json` schema test
  (every feature has name, kind, rank, label inside the domain).
- Visual, on `/interactive/drifters/pugetsound` and `/interactive/drifters/willapaandgrays`,
  light and dark, 2D and 3D: zoom to a low shoreline (Dungeness Spit, Long Beach
  peninsula, Willapa mudflats) and confirm criteria 1.1–1.3; play at 2× and watch the
  coast for flicker.
- Performance: Chrome performance trace of 10 s playback before and after; compare
  mean frame time (criterion 1.7).
- Labels: screenshot at zoom 7, 9, 11 in both themes; count labels at regional zoom
  (criterion 2.2); confirm drifter hover still works with labels on.
- Detail: screenshots at maximum zoom, flat and tilted, at 1× and 2× pixel ratio, at
  the focus areas and at one place outside them, before and after.
- Spikes: the recorded checklist of locations, before and after, at maximum pitch;
  fly along a tile boundary looking for cracks.
- Own data: network panel filtered to image and `.pbf` requests shows only our tile
  hosts; the allow-list test passes.
- Bathymetry: both themes, 2D and 3D, at regional, Puget Sound and maximum zoom;
  drifters playing; toggle off and on; Willapa Bay tidal flats read as water;
  frame-time trace before and after (criterion 6.12).
