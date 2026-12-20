# Map layers: requirements

Improvements that apply to every map on the site: land is always drawn above ocean
data, named water bodies appear as unobtrusive labels, the map stays sharp and free
of terrain spikes when zoomed in, and the sea floor shows faintly through the water.

## Background

- All maps render through `components/map/deck/deck-map.tsx` with the layer list
  `[terrainLayer, ...basemap, ...extraLayers]`.
- Land currently hides drifters only through the depth buffer: the terrain mesh rises
  above z = 0 and drifters are drawn at z = 0 with `SEA_LEVEL_OVERLAY`
  (`depthWriteEnabled: false`).
- `components/map/deck/terrain.ts` treats everything below +3 m as water and clamps
  it to −2 m. This is deliberate: the bare-earth elevation puts tidal mudflats (most
  of Willapa Bay) 1–3 m above sea level, and without the clamp they would hide
  drifters in water. The side effect is that beaches, spits, low islands and
  shorelines under +3 m do not hide anything, and a drifter dot or track can paint
  over them.
- The elevation tiles stop at zoom 11 and the basemap water polygons at zoom 13, so
  the two coastlines disagree when zoomed in.
- There are no place-name labels on any map.

## 1. Land above data

**Story.** As a viewer, I want drifters, tracks and coloured fields to stop at the
shoreline, so the map reads as water moving around land and the coast stays visible.

Acceptance criteria:

1. No data mark (drifter dot, track, pathway trail, field colour, particle) is
   visible over land at any zoom from the map's minimum to maximum, in both 2D and 3D
   (pitched) views.
2. The land/water boundary used for hiding data is the same one the basemap draws as
   the coastline. A drifter is never hidden in an area the basemap shows as water,
   including the Willapa Bay and Grays Harbor mudflats.
3. A drifter dot that straddles the shoreline is cut cleanly at the coast; the part
   over water remains visible.
4. Hover and click still pick drifters and tracks over water. Land does not block
   picking of a mark whose centre is in water.
5. The selection reticule and its labels (`components/map/deck/reticule.ts`) stay on
   top of everything, as today.
6. The coastline shows no flicker or z-fighting while panning, zooming, rotating or
   during playback.
7. Frame time on the Puget Sound drifter page does not rise by more than 1 ms on a
   mid-range laptop compared with main.
8. Works in light and dark themes with the existing basemap palettes
   (`components/map/deck/basemap.ts`).
9. Applies automatically to any layer passed through `DeckMap`'s `layers` prop; a new
   page does not have to opt in.

## 2. Named water bodies

**Story.** As a viewer who does not know the region, I want to see where the Strait
of Juan de Fuca, Hood Canal, Admiralty Inlet and similar features are, so the text on
the page and the motion on the map make sense. As a viewer who does know it, I do not
want labels in the way.

Acceptance criteria:

1. Named features covered: straits, sounds, canals, inlets, passages, channels,
   basins, bays, harbours and major river mouths within the model domain, on both the
   US and Canadian sides. Initial list of at least 40 features, including Strait of
   Juan de Fuca, Strait of Georgia, Puget Sound, Hood Canal, Admiralty Inlet,
   Possession Sound, Saratoga Passage, Whidbey Basin, Main Basin, South Sound,
   Tacoma Narrows, Haro Strait, Rosario Strait, Bellingham Bay, Willapa Bay, Grays
   Harbor and the Columbia River mouth.
2. Each feature has a rank that sets the zoom at which it first appears. At the
   regional zoom no more than about 8 labels are on screen; more appear as the viewer
   zooms in.
3. Labels never overlap each other. When two would collide, the lower-ranked one is
   hidden.
4. Label style is quiet: italic, letter-spaced, in a tone close to the water colour,
   and clearly lower contrast than any data mark. Labels sit above the water and data
   but never draw attention away from them. Long, narrow features (straits, canals,
   passages) are labelled along their axis.
5. Labels do not respond to hover or click by default, so they never get in the way
   of picking drifters. An optional "places" mode makes them interactive: hovering or
   tapping a name outlines that feature's extent.
6. One control on the map turns labels off and on. The choice is remembered for the
   session. Default is on.
7. Labels are legible in light and dark themes, in 2D and 3D.
8. Label data loads once, is under 150 KB gzipped, and does not delay the first map
   frame.
9. Each named feature is available to site search (see `site-search`) and has a
   camera target, so a search result or a link in a docs page can fly the map to it.
10. Every source used is recorded with its licence, and any required attribution is
    shown in the map attribution (`components/map/attribution.tsx`).

## 3. Detail at maximum zoom

**Report.** The map looks pixelated when zoomed in, from a lack of detail at maximum
zoom.

What the code and data do today:

- The map zooms to deck.gl zoom 14 (`MAX_ZOOM` in `deck-map.tsx`).
- Our terrain tiles stop at zoom 11, about 76 m per pixel (the `terrain-tiles`
  repository builds zooms 5–11). Beyond that, deck.gl stretches the zoom 11 tiles,
  up to 8× at maximum zoom, although the US source data is about 10 m.
- The vector basemap stops at zoom 13. Vector data stays sharp when over-zoomed, but
  the basemap is draped: it is first painted into a texture per terrain tile, then
  laid on the mesh. With terrain tiles capped at zoom 11, each of those textures
  covers a large area, so coastlines and land-cover edges turn blocky when zoomed in.
  This is probably the larger part of the pixelated look, and needs confirming.

Acceptance criteria:

1. At maximum zoom, coastlines, water edges and land-cover edges are sharp: no
   visible stair-steps or blur at 1× and 2× device pixel ratio.
2. At maximum zoom, terrain shading shows real relief detail, not stretched blocks.
   The terrain data in view has a ground resolution of 20 m per pixel or better
   wherever the source data allows (US side; the Canadian source is 30 m).
3. The areas the site is about get full detail first: Puget Sound, Hood Canal, the
   San Juan Islands and Strait of Juan de Fuca shores, Willapa Bay, Grays Harbor and
   the Columbia River mouth. Elsewhere the map may fall back to coarser data, with no
   visible seam where the two meet.
4. If full detail cannot be provided everywhere, the maximum zoom is limited to what
   looks good, per region if needed. Showing a pixelated map is not acceptable.
5. Zooming in does not show a blurry map for more than 1 s on a 20 Mbit/s connection
   before detail arrives, and tiles already seen come from cache.
6. Frame time while panning at maximum zoom stays within 16 ms on a mid-range laptop.
7. Hosting stays within the limits of wherever the tiles live (see `design.md`; the
   current host is GitHub Pages).

## 4. No terrain spikes

**Report.** The terrain has odd spikes when zoomed in. Use the smoothing effect.

What the code does today (`components/map/deck/terrain.ts`):

- A despike step replaces a pixel that differs from the median of its 3 × 3
  neighbourhood by more than 30 m. It skips the outer row and column of every tile,
  and it cannot remove a spike two or more pixels wide or one smaller than 30 m.
- A smoothing step (`smoothLand`, a land-only blur) exists but is switched off for
  our own tiles (`smoothMaxZoom: -1`). It is only on for the AWS fallback.
- Heights are exaggerated 2× (`TERRAIN_EXAGGERATION`), which doubles any artefact.

Acceptance criteria:

1. No spikes, pits or needle-like artefacts are visible on land or along the shore at
   any zoom, in 3D at any pitch up to the maximum, on a checklist of at least ten
   locations including the places where spikes are seen today (to be recorded with
   screenshots when the work starts).
2. No cracks, walls or steps along terrain tile edges.
3. Smoothing is applied to our own terrain data, at a strength that removes noise
   without flattening real features: ridges, bluffs and valleys remain recognisable
   and the coastline does not move.
4. Bad values are fixed in the tile build where possible, so the browser does less
   work per tile; the browser keeps a cheap safety check.
5. Terrain tile processing does not make tiles appear later than they do today.

## 5. Our own terrain data

**Request.** Confirm the map uses our own terrain data, not an AWS or other
third-party service.

Checked for this spec:

- By default the terrain comes from our own tiles,
  `https://xanderfehsenfeld.github.io/terrain-tiles/{z}/{x}/{y}.png`, built from USGS
  3DEP and NRCan MRDEM by the `terrain-tiles` repository. The host answers for zooms
  up to 11 and returns 404 for zoom 12 and above.
- The AWS Terrain Tiles are used only if `NEXT_PUBLIC_TERRAIN_TILES_URL` is set to
  `aws`. It is not set in the local `.env.local` or in any workflow in this
  repository.
- Not checked: the environment variables configured on the hosting side (Netlify).
- The vector basemap also comes from our own tiles
  (`xanderfehsenfeld.github.io/openmap-tiles-demo`).
- `.env.local` still defines `NEXT_PUBLIC_MAPTILER_KEY`, which no code on main reads.

Acceptance criteria:

1. Production uses our own terrain and basemap tiles. Confirm the Netlify
   environment does not set `NEXT_PUBLIC_TERRAIN_TILES_URL`.
2. The map makes no requests to third-party tile services. A test or a check in CI
   fails if the built site references `amazonaws.com/elevation-tiles-prod`,
   `maptiler` or other tile hosts not on an allow-list.
3. The AWS fallback is either removed from `terrain.ts` or kept only as a clearly
   marked development option that cannot be enabled in a production build.
4. The unused MapTiler key is removed from local environment files and from any
   hosting configuration.
5. The attribution shown on the map names the sources actually in use.

## 6. Subtle bathymetry under semi-transparent water

**Request.** The water should look like a semi-transparent plane, in a colour close
to today's, with the sea floor partly visible beneath it.

What the code and data do today: there is no sea floor. The terrain tiles are built
with all water flattened to −2 m, tiles that are entirely water are left out, and
`terrain.ts` flattens anything below +3 m again in the browser. Water is the vector
basemap's opaque water fill draped on that flat surface.

Acceptance criteria:

1. The sea floor is part of the 3D scene: channels, basins, sills, banks, the shelf
   and the shelf break have real shape, visible when the map is tilted.
2. The water is a flat, semi-transparent surface at sea level, in the same colour
   family as today's water in each theme. Seen from above, the map's overall colour
   is close to today's.
3. The effect is subtle: shallow water looks slightly lighter and deep water slightly
   darker or more saturated, and relief shading of the sea floor shows faintly
   through. A first-time viewer sees water with depth, not a relief map of the
   sea floor.
4. Data stays the most prominent thing on the water. Drifters, tracks, pathways and
   the reticule sit on the water surface and keep at least their current contrast.
   On pages that colour the water by a variable (PR #102, forecast explorer), the
   bathymetry is hidden or reduced further by default so it cannot be mistaken for
   data.
5. Works in 2D as well as 3D. In 2D the depth shows as a soft tint and shading, with
   no parallax needed.
6. Works in light and dark themes.
7. Depth exaggeration is chosen separately from land exaggeration, so the sea floor
   reads clearly without looking like a canyon.
8. The shoreline is clean: no gap, sliver or z-fighting where the water surface meets
   land, including tidal flats (Willapa Bay, Grays Harbor), which must still read as
   water where the basemap shows water.
9. Land still hides data (section 1), and nothing below the water surface ever hides
   data.
10. A control turns the effect off (flat, opaque water as today). It is remembered
    for the session.
11. No visible steps where bathymetry sources of different resolution meet, and no
    made-up detail: where only coarse depth data exists, the sea floor is smooth.
12. Performance: no more than 2 ms added per frame on a mid-range laptop; the map's
    first frame is not delayed.
13. Bathymetry sources are attributed on the map, and every source's licence allows
    this use.
14. Hovering water can show the depth at that point (optional, off by default on
    pages where hover already shows something else).

## 7. Terrain loading must not slow the map

**Report.** There is a noticeable performance drop while terrain loads.

What the code does today (`components/map/deck/terrain.ts`): every elevation tile is
fetched, decoded through a canvas, despiked, clamped, re-encoded as a BMP, meshed and
given normals, all on the main thread (`worker: false`, chosen because starting the
loaders.gl worker cost about 1.5 s per tile). The mesh detail is the same everywhere
(`meshMaxError: 3`), including mountains far from the water.

Acceptance criteria:

1. While terrain tiles load, panning, zooming and playback stay responsive: no single
   main-thread task longer than 50 ms caused by terrain, measured on a mid-range
   laptop while loading a fresh view.
2. Drifters and other data appear and animate without waiting for terrain. Terrain
   fills in afterwards.
3. Terrain is detailed only where it matters: near the water. Away from the shore
   (mountains, interior) meshes are coarser and tiles come from lower zooms.
4. Tiles outside the view are not loaded, and tiles that scroll out of view before
   they finish are cancelled.
5. Higher-zoom terrain (section 3) is requested only when the camera is zoomed in
   far enough to need it.
6. Returning to an area already seen does not redo the work.
7. Total triangles on screen at the Puget Sound default view are no more than today.

## Out of scope

- Underwater camera views or flying below the surface.
- Tides: the water surface is fixed at mean sea level.

- Land place names (cities, roads). The basemap stays label-free on land.
- Editing or drawing regions in the browser.
- Region averages for charts (PR #102 has its own preset boxes). A later step could
  swap those boxes for these polygons; noted in `design.md`.

## Open questions

1. Is the coastline of record the basemap's (OpenStreetMap, via the self-hosted
   OpenMapTiles set) or the model's land mask? This spec assumes the basemap, because
   that is what the viewer sees. Fields from the model then get clipped slightly at
   the coast.
2. Should Indigenous place names be shown where they exist (for example as a second
   name in "places" mode)? This affects which sources are needed.
3. Are informal oceanographic names (Main Basin, Whidbey Basin, South Sound) wanted
   even though gazetteers do not list them? This spec assumes yes, added by hand.
4. **Which depths are "true"?** The site shows LiveOcean model output. The sea floor
   can come from surveyed bathymetry (more detail, looks right) or from the model's
   own bathymetry grid (coarser, but it is what the drifters and fields were computed
   on). This spec assumes surveyed bathymetry for looks, and says so in the
   attribution. Confirm.
5. **How subtle?** The spec aims for "barely there from above, clearly there when
   tilted". A screenshot review of two or three strengths is planned before choosing.
6. **Maximum zoom.** Is full detail everywhere required, or is full detail in the
   named focus areas with a lower zoom limit elsewhere acceptable? This decides the
   hosting size.
