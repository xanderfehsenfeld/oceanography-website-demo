# Basemap tiles

Vector tiles in the [OpenMapTiles](https://openmaptiles.org/schema/) schema,
cut down to what the site draws: `water`, `waterway`, `landcover`, `landuse`,
`park` and `place` (no roads or buildings). Zooms 6-13, bounds -129.08, 43.5
to -118.48, 52.02, uncompressed `.pbf` files and a TileJSON `metadata.json`:

```
https://xanderfehsenfeld.github.io/openmap-tiles-demo/{z}/{x}/{y}.pbf
https://xanderfehsenfeld.github.io/openmap-tiles-demo/metadata.json
```

Built by `build.sh` with [tilemaker](https://github.com/systemed/tilemaker)
(`config.json`, `process.lua`: tilemaker's OpenMapTiles profile, trimmed)
from the Geofabrik extracts of Washington, Oregon and British Columbia, the
OpenStreetMap coastline water polygons from osmdata.openstreetmap.de, and
Natural Earth 10 m urban areas and glaciers. Tiles with nothing in them are
not written; the site treats a missing basemap tile as empty.

Map data (c) [OpenStreetMap](https://www.openstreetmap.org/copyright)
contributors (ODbL). Natural Earth is public domain.
