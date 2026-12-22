#!/usr/bin/env bash
# Build the vector basemap (OpenMapTiles schema, cut down to what the site
# draws) with tilemaker. See README.md.
#
#   tiles/basemap/build.sh            # download what is missing, then build
#   BASEMAP_REFRESH=1 tiles/basemap/build.sh   # fetch fresh OSM extracts first
#
# Needs docker, osmium-tool, curl and unzip. Work files (about 3 GB) go to
# build/ beside this script, or to $BASEMAP_BUILD; the tile set to out/, or to
# $BASEMAP_OUT.
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
WORK="${BASEMAP_BUILD:-$HERE/build}"
OUT="${BASEMAP_OUT:-$HERE/out}"
# west,south,east,north: keep in step with BOUNDS in ../terrain/build_terrain.py
BBOX="-129.08,43.5,-118.48,52.02"
# tilemaker at the commit the published tiles were made with
TILEMAKER_REF="21a71cdead2a0915df459d3f5ad90b7d1ebe6cb0"
GEOFABRIK="https://download.geofabrik.de/north-america"
EXTRACTS=(us/washington us/oregon canada/british-columbia)
NATURAL_EARTH="https://naciscdn.org/naturalearth/10m/cultural"
NATURAL_EARTH_PHYS="https://naciscdn.org/naturalearth/10m/physical"

mkdir -p "$WORK/osm" "$WORK/coastline" "$WORK/landcover"

fetch() { # url file
  if [[ ! -s "$2" || -n "${BASEMAP_REFRESH:-}" && "$2" == *.osm.pbf ]]; then
    echo "download $1"
    curl -4 -fL --retry 3 -o "$2.part" "$1" && mv "$2.part" "$2"
  fi
}

# OpenStreetMap: the three Geofabrik extracts that cover the area, cut to it
REGION="$WORK/osm/region.osm.pbf"
if [[ ! -s "$REGION" || -n "${BASEMAP_REFRESH:-}" ]]; then
  parts=()
  for e in "${EXTRACTS[@]}"; do
    f="$WORK/osm/$(basename "$e").osm.pbf"
    fetch "$GEOFABRIK/$e-latest.osm.pbf" "$f"
    parts+=("$f")
  done
  for f in "${parts[@]}"; do
    osmium extract --overwrite -b "$BBOX" -s smart -o "${f%.osm.pbf}.cut.osm.pbf" "$f"
  done
  osmium merge --overwrite -o "$REGION" "${parts[@]/%.osm.pbf/.cut.osm.pbf}"
fi

# Sea polygons from the OSM coastline, and Natural Earth for the low zooms
if [[ ! -s "$WORK/coastline/water_polygons.shp" ]]; then
  fetch https://osmdata.openstreetmap.de/download/water-polygons-split-4326.zip "$WORK/water-polygons.zip"
  unzip -o -j "$WORK/water-polygons.zip" -d "$WORK/coastline"
fi
for name in ne_10m_urban_areas:cultural ne_10m_antarctic_ice_shelves_polys:physical ne_10m_glaciated_areas:physical; do
  n="${name%%:*}"; kind="${name##*:}"
  [[ -s "$WORK/landcover/$n/$n.shp" ]] && continue
  base=$([[ $kind == cultural ]] && echo "$NATURAL_EARTH" || echo "$NATURAL_EARTH_PHYS")
  fetch "$base/$n.zip" "$WORK/landcover/$n.zip"
  unzip -o "$WORK/landcover/$n.zip" -d "$WORK/landcover/$n"
done

# tilemaker itself
if ! docker image inspect "tilemaker:$TILEMAKER_REF" >/dev/null 2>&1; then
  docker build -t "tilemaker:$TILEMAKER_REF" "https://github.com/systemed/tilemaker.git#$TILEMAKER_REF"
fi

rm -rf "$OUT.new"
mkdir -p "$OUT.new" "$WORK/store"
docker run --rm \
  --user "$(id -u):$(id -g)" \
  -v "$HERE:/src:ro" -v "$WORK:/work" -v "$(dirname "$OUT"):/out" \
  "tilemaker:$TILEMAKER_REF" \
  --input "/work/osm/region.osm.pbf" \
  --output "/out/$(basename "$OUT").new" \
  --config /src/config.json --process /src/process.lua \
  --bbox "$BBOX" --store /work/store
rm -rf "$WORK/store" "$OUT"
mv "$OUT.new" "$OUT"

bytes=$(find "$OUT" -type f -printf '%s\n' | awk '{s += $1} END {print s}')
echo "basemap: $(find "$OUT" -name '*.pbf' | wc -l) tiles, $((bytes / 1000000)) MB in $OUT"
if (( bytes > 900000000 )); then
  echo "basemap: over the 900 MB budget (GitHub Pages allows 1 GB)" >&2
  exit 1
fi
