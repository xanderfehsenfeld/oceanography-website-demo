# Map tiles

The deck.gl maps draw two tile sets that the site does not serve itself.
Each is built here and published to its own GitHub Pages site:

| Folder | What | Published at | Host repository |
|---|---|---|---|
| `terrain/` | Elevation, land and sea floor, as `hq16` tiles plus `manifest.json` | `https://xanderfehsenfeld.github.io/terrain-tiles/` | `xanderfehsenfeld/terrain-tiles` |
| `basemap/` | Vector basemap (OpenMapTiles schema, cut down to water, land cover, land use, parks, waterways and places) | `https://xanderfehsenfeld.github.io/openmap-tiles-demo/` | `xanderfehsenfeld/openmap-tiles-demo` |

The URLs are in `components/map/deck/terrain.ts` and `components/map/deck/basemap.ts`
(and `scripts/places/water.ts`). The terrain build reads the published
basemap to decide where the sea is, so build and publish the basemap first
when both change.

## Building

```shell
tiles/basemap/build.sh                      # docker, osmium-tool; about 15 min
(cd tiles/terrain && python3 build_terrain.py && python3 validate.py)
```

See `terrain/README.md` for the terrain build's steps, sources and the
rules its tiles follow. The basemap build downloads the Geofabrik extracts for
Washington, Oregon and British Columbia, cuts them to the area, and runs
[tilemaker](https://github.com/systemed/tilemaker) at a pinned commit with
`basemap/config.json` and `basemap/process.lua` (tilemaker's OpenMapTiles
profile, trimmed). `BASEMAP_REFRESH=1` fetches fresh OpenStreetMap data.

Both builds write to `out/` beside their scripts and keep their work files
in `build/`; both are ignored by git.

## Publishing

```shell
tiles/publish.sh basemap
tiles/publish.sh terrain
```

The host repositories hold no code and no history: `publish.sh` replaces
their `main` with a single commit holding `site/` (the built tiles), a short
README and the Pages workflow, deletes their other branches, and the workflow
deploys `site/`. It asks before pushing.

## Size

GitHub Pages refuses a site over 1 GB. Each tile set is its own site, so
each has its own 1 GB. `publish.sh` stops at 950 MB and the basemap build at
900 MB. The terrain build fills 940 MB on purpose: zooms 5-12 everywhere,
then as much zoom 13 as fits (see `terrain/README.md`).
