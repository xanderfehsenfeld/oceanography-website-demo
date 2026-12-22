#!/usr/bin/env python3
"""
Build Terrarium elevation tiles, land and sea floor, for the oceanography
website's 3D maps. See README.md for the sources, the rules and the manifest.

The build is a chain of resumable steps; each writes into build/ (ignored by
git, or $TERRAIN_BUILD) and is skipped when its output is already there:

  mask     Salt-water mask from the basemap's own vector tiles (layer `water`,
           class `ocean`), at zoom-13 resolution along the shore.
  plan     Which tiles exist at each zoom, and which get zoom 12 / 13 detail.
  bathy    Download sea-floor depths (NOAA NCEI coastal DEMs, British Columbia
           3", ETOPO 2022) from the NCEI ImageServer, one source at a time.
  land     Land at zoom-11 resolution for the whole area (build/mosaic.tif,
           3DEP + MRDEM) and at zoom-13 resolution for the detail tiles.
  compose  Clean the land, blend the bathymetry sources, apply the land/sea
           sign rule, and write one continuous raster per zoom.
  tiles    Cut every tile of a zoom from that zoom's raster, write the
           manifest, and check the size budget.

Usage:
  python3 build_terrain.py            # every step that is not done yet
  python3 build_terrain.py compose tiles --force   # redo given steps
  python3 validate.py                 # checks and preview images
  ../publish.sh terrain               # replace what GitHub Pages serves

Requires GDAL with Python bindings, numpy, scipy and Pillow, e.g. on
Debian/Ubuntu:
  sudo apt install gdal-bin python3-gdal python3-numpy python3-scipy python3-pil
"""

from __future__ import annotations

import argparse
import json
import math
import os
import struct
import sys
import time
import urllib.error
import urllib.request
import zlib
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from pathlib import Path

import numpy as np
from osgeo import gdal, ogr
from scipy import ndimage

gdal.UseExceptions()

# ----------------------------------------------------------------------------
# Configuration
# ----------------------------------------------------------------------------

# Same area as the vector basemap tiles (openmap-tiles-demo metadata.json)
BOUNDS = (-129.08, 43.5, -118.48, 52.02)  # west, south, east, north

MIN_ZOOM = 5
BASE_ZOOM = 11  # highest zoom built for the whole area, sea included
MAX_ZOOM = 13  # highest zoom anywhere (zoom 13 only where chosen)
# All-water tiles above this zoom exist only near land (see plan_tiles)
OCEAN_ZOOM = 9

# The sign rule. Salt water (the basemap's `ocean` polygons) is at or below
# SEA_MAX_M; everything else is at or above LAND_MIN_M.
SEA_MAX_M = -0.5
LAND_MIN_M = 0.5

# Heights are rounded to this step (metres) before encoding. The site doesn't
# need centimetres, and rounding makes the tiles compress much better.
HEIGHT_STEP_M = 0.25
TILE_EXT = "bin"  # tiles are {z}/{x}/{y}.bin in the hq16 encoding

# GitHub Pages refuses a site over 1 GB. Zooms 5-12 must fit; zoom 13 fills
# what is left, the most useful tiles first (choose_zoom13).
SIZE_BUDGET_MB = 940
MANIFEST_ROOM = 400_000  # bytes kept free for manifest.json
# Zoom-13 detail along the salt-water shore counts this many times as much as
# inland: the maps are about the water, and the camera is mostly on it
SHORE_WEIGHT = 2.0

USER_AGENT = "terrain-tiles-build/1.0"

WORLD = 2 * math.pi * 6378137  # Web Mercator world width, metres
ORIGIN = WORLD / 2
TILE_PX = 256

# Work files (about 20 GB). TERRAIN_BUILD can point at a cache kept elsewhere.
BUILD = Path(os.environ.get("TERRAIN_BUILD", "build"))
# Where the finished tile set is written; tiles/publish.sh pushes it to Pages
OUT_DIR = os.environ.get("TERRAIN_OUT", "out")
PUBLISHED_URL = "https://xanderfehsenfeld.github.io/terrain-tiles"

DEP3_URL = (
    "https://prd-tnm.s3.amazonaws.com/StagedProducts/Elevation/13/TIFF/current/"
    "n{lat}w{lon}/USGS_13_n{lat}w{lon}.tif"
)
MRDEM_URL = (
    "https://canelevation-dem.s3.ca-central-1.amazonaws.com/mrdem-30/mrdem-30-dtm.tif"
)

# The basemap the website draws (OpenMapTiles schema, from OpenStreetMap). Its
# `water` polygons with class `ocean` are the coastline of record.
BASEMAP_URL = "https://xanderfehsenfeld.github.io/openmap-tiles-demo/{z}/{x}/{y}.pbf"
BASEMAP_MAX_ZOOM = 13
# To build from basemap tiles that are not published yet, set the environment
# variable BASEMAP_DIR to a local directory laid out the same way
# ({z}/{x}/{y}.pbf). It is then read instead of the address above, and
# build/basemap is not used.
BASEMAP_DIR = os.environ.get("BASEMAP_DIR")

# NOAA NCEI's mosaic of its coastal DEMs. One raster (or group of rasters) is
# requested at a time with a LockRaster mosaic rule, so that we do the
# blending ourselves and can feather the joins.
NCEI_URL = (
    "https://gis.ngdc.noaa.gov/arcgis/rest/services/DEM_mosaics/DEM_all/ImageServer"
)

# Bathymetry sources, lowest priority first; each later one is feathered over
# the ones before it. `where` selects rasters in the NCEI mosaic's catalog,
# `zoom` is the resolution it is downloaded at, `offset` converts its vertical
# datum to (approximately) NAVD 88: tidal datums at NOAA stations in the area
# put mean high water 2.2-2.5 m and mean sea level 1.1-1.3 m above NAVD 88.
MHW = 2.3
MSL = 1.2
BATHY_SOURCES = [
    # name, catalog query, zoom, datum offset (m)
    ("etopo", "Name = 'ETOPO_2022_v1_15s_bed_elev'", 8, MSL),
    ("bc3", "Name = 'british_columbia_3sec'", 11, MSL),
    ("barkley", "Name = 'barkley_sound_1_navd88_2016'", 12, 0.0),
    ("sanjuan", "Name = 'sji_wa_mhw_wgs84'", 12, MHW),
    ("lapush", "Name = 'la_push_wa'", 12, MHW),
    ("taholah", "Name = 'taholah_wa_1_3s'", 12, MHW),
    ("porttownsend", "Name = 'port_townsend_wa_1-3_arc-second_navd88'", 12, 0.0),
    ("astoria", "Name = 'astoria_mhw'", 12, MHW),
    ("portorford", "Name = 'port_orford_or'", 12, MHW),
    ("centralor", "Name = 'central_oregon_13_navd88_2015'", 12, 0.0),
    ("garibaldi", "Name = 'garibaldi_or_13_navd88_v2'", 12, 0.0),
    ("pugetsound", "Name = 'pugetsound_navd88'", 12, 0.0),
    ("juandefuca", "Name = 'strait_of_juan_de_fuca_13_navd88_2015'", 12, 0.0),
    ("centralwa", "Name = 'central_washington_13_navd88_2015'", 12, 0.0),
    ("portalberni", "Name = 'port_alberni_13_navd88_2016'", 12, 0.0),
    ("cudem", "Name LIKE 'ncei19_%'", 12, 0.0),  # 1/9" tiles, one vintage per tile
]
# Joins between bathymetry sources are blended over this distance
FEATHER_M = 2500.0

# Zoom 12 exists under every zoom-11 tile with land in it. Zoom 13 is built
# for the same tiles but published only where it adds the most (see
# choose_zoom13), on the United States side, where the land source (3DEP,
# ~10 m) has that much detail; Canada's MRDEM is 30 m, which zoom 12 already
# oversamples. A rough outline of the US side of the boundary through the
# straits (lon, lat); precision of a kilometre or two is enough for choosing
# whole tiles.
US_SIDE = [
    (-126.0, 43.0), (-126.0, 48.50), (-124.725, 48.494), (-124.01, 48.297),
    (-123.542, 48.225), (-123.247, 48.284), (-123.115, 48.423),
    (-123.219, 48.548), (-123.268, 48.694), (-123.008, 48.767),
    (-123.008, 48.831), (-123.322, 49.002), (-118.0, 49.002), (-118.0, 43.0),
]  # fmt: skip
# Tiles of the first version of this tile set that the rules below would leave
# out: open ocean west of Vancouver Island and at the north-west corner where
# MRDEM has +0.25 m of noise, which the first build took for land. Kept (with
# their siblings) so that no published tile address disappears.
KEEP_TILES = [(11, 292, 694), (11, 293, 694), (11, 295, 696), (11, 289, 676)]

gdal.SetConfigOption("GDAL_DISABLE_READDIR_ON_OPEN", "EMPTY_DIR")
gdal.SetConfigOption("CPL_VSIL_CURL_ALLOWED_EXTENSIONS", ".tif")
gdal.SetConfigOption("GDAL_HTTP_MULTIRANGE", "YES")
gdal.SetConfigOption("GDAL_HTTP_MERGE_CONSECUTIVE_RANGES", "YES")
gdal.SetConfigOption("GDAL_HTTP_USERAGENT", USER_AGENT)
gdal.SetConfigOption("GDAL_HTTP_MAX_RETRY", "5")
gdal.SetConfigOption("GDAL_HTTP_RETRY_DELAY", "3")
gdal.SetConfigOption("GDAL_CACHEMAX", "256")

NODATA = -32768.0

# ----------------------------------------------------------------------------
# Tile and grid geometry
# ----------------------------------------------------------------------------


def lnglat_to_merc(lng: float, lat: float) -> tuple[float, float]:
    x = lng * WORLD / 360
    y = math.log(math.tan(math.pi / 4 + math.radians(lat) / 2)) * 6378137
    return x, y


def merc_to_lnglat(x: float, y: float) -> tuple[float, float]:
    return x * 360 / WORLD, math.degrees(2 * math.atan(math.exp(y / 6378137)) - math.pi / 2)


def tile_size_m(z: int) -> float:
    return WORLD / 2**z


def tile_range(z: int) -> tuple[range, range]:
    """Tiles at zoom z that intersect BOUNDS."""
    west, south, east, north = BOUNDS
    x0, y0 = lnglat_to_merc(west, north)
    x1, y1 = lnglat_to_merc(east, south)
    size = tile_size_m(z)
    xs = range(math.floor((x0 + ORIGIN) / size), math.floor((x1 + ORIGIN) / size) + 1)
    ys = range(math.floor((ORIGIN - y0) / size), math.floor((ORIGIN - y1) / size) + 1)
    return xs, ys


def tile_bounds(z: int, x: int, y: int) -> tuple[float, float, float, float]:
    """minx, miny, maxx, maxy in Web Mercator metres."""
    size = tile_size_m(z)
    minx = x * size - ORIGIN
    maxy = ORIGIN - y * size
    return minx, maxy - size, minx + size, maxy


def tile_lnglat_bounds(z: int, x: int, y: int) -> tuple[float, float, float, float]:
    minx, miny, maxx, maxy = tile_bounds(z, x, y)
    w, s = merc_to_lnglat(minx, miny)
    e, n = merc_to_lnglat(maxx, maxy)
    return w, s, e, n


# The area with full data ("coverage") is the zoom-11 tiles that intersect
# BOUNDS. Rasters for zooms 11-13 are grids over exactly this area.
COV_XS, COV_YS = tile_range(BASE_ZOOM)
COV_NX, COV_NY = len(COV_XS), len(COV_YS)


def grid_size(z: int) -> tuple[int, int]:
    """Width, height in pixels of the coverage grid at zoom z >= 11."""
    f = 2 ** (z - BASE_ZOOM) * TILE_PX
    return COV_NX * f, COV_NY * f


def grid_res(z: int) -> float:
    return tile_size_m(z) / TILE_PX


def grid_origin() -> tuple[float, float]:
    minx, _, _, maxy = tile_bounds(BASE_ZOOM, COV_XS.start, COV_YS.start)
    return minx, maxy


def grid_geotransform(z: int) -> tuple[float, ...]:
    ox, oy = grid_origin()
    r = grid_res(z)
    return (ox, r, 0.0, oy, 0.0, -r)


def ground_m_per_px(z: int, lat: float = 47.8) -> float:
    return grid_res(z) * math.cos(math.radians(lat))


SRS_3857 = 'PROJCS["WGS 84 / Pseudo-Mercator",GEOGCS["WGS 84",DATUM["WGS_1984",SPHEROID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],UNIT["degree",0.0174532925199433]],PROJECTION["Mercator_1SP"],PARAMETER["central_meridian",0],PARAMETER["scale_factor",1],PARAMETER["false_easting",0],PARAMETER["false_northing",0],UNIT["metre",1],EXTENSION["PROJ4","+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +wktext +no_defs"],AUTHORITY["EPSG","3857"]]'  # noqa: E501


def create_grid(path: Path, z: int, dtype=gdal.GDT_Float32, nodata=None, block=512):
    """A sparse, tiled GeoTIFF over the coverage grid at zoom z."""
    w, h = grid_size(z)
    opts = [
        "TILED=YES", f"BLOCKXSIZE={block}", f"BLOCKYSIZE={block}",
        "COMPRESS=DEFLATE", "ZLEVEL=1", "BIGTIFF=YES", "SPARSE_OK=YES",
    ]  # fmt: skip
    if dtype == gdal.GDT_Float32:
        opts.append("PREDICTOR=3")
    ds = gdal.GetDriverByName("GTiff").Create(str(path), w, h, 1, dtype, opts)
    ds.SetGeoTransform(grid_geotransform(z))
    ds.SetProjection(SRS_3857)
    if nodata is not None:
        ds.GetRasterBand(1).SetNoDataValue(nodata)
    return ds


def read_window(band, x0: int, y0: int, w: int, h: int, fill) -> np.ndarray:
    """Read a window that may hang over the raster's edge; outside is `fill`."""
    W, H = band.XSize, band.YSize
    out = np.full((h, w), fill, dtype=gdal_array_type(band))
    cx0, cy0 = max(x0, 0), max(y0, 0)
    cx1, cy1 = min(x0 + w, W), min(y0 + h, H)
    if cx1 > cx0 and cy1 > cy0:
        out[cy0 - y0 : cy1 - y0, cx0 - x0 : cx1 - x0] = band.ReadAsArray(
            cx0, cy0, cx1 - cx0, cy1 - cy0
        )
    return out


def read_raster(path: Path, x0: int, y0: int, w: int, h: int, fill) -> np.ndarray:
    ds = gdal.Open(str(path))  # keep the dataset alive while its band is read
    return read_window(ds.GetRasterBand(1), x0, y0, w, h, fill)


def gdal_array_type(band):
    return {gdal.GDT_Byte: np.uint8, gdal.GDT_Float32: np.float32}[band.DataType]


def done(step: str) -> Path:
    return BUILD / f"{step}.done"


def log(*a):
    print(*a, flush=True)


# ----------------------------------------------------------------------------
# Downloads
# ----------------------------------------------------------------------------


def http_get(url: str, tries: int = 5, timeout: int = 180) -> bytes | None:
    """GET with retries. A 404 is None."""
    for attempt in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            err = e
        except Exception as e:  # noqa: BLE001  (timeouts, resets)
            err = e
        time.sleep(2 + 4 * attempt)
    raise RuntimeError(f"GET {url}: {err}")


def cached_get(url: str, path: Path) -> bytes | None:
    """Download to `path` once. A 404 is remembered as an empty file."""
    if path.exists():
        data = path.read_bytes()
        return data or None
    data = http_get(url)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + f".{os.getpid()}.tmp")
    tmp.write_bytes(data or b"")
    tmp.rename(path)
    return data


# ----------------------------------------------------------------------------
# Step: mask. Salt water, from the basemap's vector tiles
# ----------------------------------------------------------------------------


def basemap_tile(z: int, x: int, y: int) -> bytes | None:
    if BASEMAP_DIR:
        path = Path(BASEMAP_DIR) / str(z) / str(x) / f"{y}.pbf"
        return (path.read_bytes() or None) if path.exists() else None
    return cached_get(
        BASEMAP_URL.format(z=z, x=x, y=y), BUILD / "basemap" / str(z) / str(x) / f"{y}.pbf"
    )


def _varint(buf: bytes, i: int) -> tuple[int, int]:
    v = shift = 0
    while True:
        c = buf[i]
        i += 1
        v |= (c & 0x7F) << shift
        if c < 0x80:
            return v, i
        shift += 7


def _fields(buf: bytes):
    """(field number, wire type, value) of a protobuf message."""
    i = 0
    while i < len(buf):
        key, i = _varint(buf, i)
        wire = key & 7
        if wire == 0:
            v, i = _varint(buf, i)
        elif wire == 2:
            n, i = _varint(buf, i)
            v, i = buf[i : i + n], i + n
        elif wire == 5:
            v, i = buf[i : i + 4], i + 4
        elif wire == 1:
            v, i = buf[i : i + 8], i + 8
        else:
            raise ValueError(f"protobuf wire type {wire}")
        yield key >> 3, wire, v


def _packed(buf: bytes) -> list[int]:
    out, i = [], 0
    while i < len(buf):
        v, i = _varint(buf, i)
        out.append(v)
    return out


def ocean_rings(data: bytes) -> tuple[list[list[tuple[int, int]]], int]:
    """Rings (in tile units) of the `water` polygons with class `ocean` in a
    Mapbox Vector Tile, and the tile's extent.

    Read by hand rather than with GDAL's MVT driver, which runs the polygons
    through GEOS and fails on the odd invalid one.
    """
    if data[:2] == b"\x1f\x8b":
        import gzip

        data = gzip.decompress(data)
    rings, extent = [], 4096
    for num, _, layer in _fields(data):
        if num != 3:
            continue
        name, keys, values, features = None, [], [], []
        for n, _, v in _fields(layer):
            if n == 1:
                name = v.decode()
            elif n == 2:
                features.append(v)
            elif n == 3:
                keys.append(v.decode())
            elif n == 4:
                values.append(next((x.decode() for m, _, x in _fields(v) if m == 1), None))
            elif n == 5:
                extent = v
        if name != "water":
            continue
        for feature in features:
            tags, kind, geom = [], 0, []
            for n, _, v in _fields(feature):
                if n == 2:
                    tags = _packed(v)
                elif n == 3:
                    kind = v
                elif n == 4:
                    geom = _packed(v)
            attrs = {keys[k]: values[v] for k, v in zip(tags[::2], tags[1::2])}
            if kind != 3 or attrs.get("class") != "ocean":
                continue
            i = x = y = 0
            ring = []
            while i < len(geom):
                cmd, count = geom[i] & 7, geom[i] >> 3
                i += 1
                if cmd == 7:  # close
                    if len(ring) >= 3:
                        rings.append(ring + ring[:1])
                    ring = []
                    continue
                for _ in range(count):
                    dx, dy = geom[i], geom[i + 1]
                    i += 2
                    x += (dx >> 1) ^ -(dx & 1)
                    y += (dy >> 1) ^ -(dy & 1)
                    if cmd == 1:
                        ring = []
                    ring.append((x, y))
    return rings, extent


def rasterize_ocean(data: bytes | None, z: int, x: int, y: int, all_touched=False):
    """Ocean polygons of one vector tile as a 256 px 0/1 raster, and 1.0 if
    the tile is certainly all sea (else None, or 0.0 for no sea at all)."""
    out = np.zeros((TILE_PX, TILE_PX), np.uint8)
    if not data:
        return out, 0.0
    rings, extent = ocean_rings(data)
    if not rings:
        return out, 0.0
    minx, miny, maxx, maxy = tile_bounds(z, x, y)
    scale = (maxx - minx) / extent
    # Outer rings and holes wind opposite ways; which is which does not matter
    # for filling by the even-odd rule, so everything goes in one polygon set.
    def area(r):
        return sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(r, r[1:]))

    polys, current = [], None
    for r in rings:
        g = ogr.Geometry(ogr.wkbLinearRing)
        for px, py in r:
            g.AddPoint_2D(minx + px * scale, maxy - py * scale)
        if area(r) > 0 or current is None:  # an outer ring starts a polygon
            current = ogr.Geometry(ogr.wkbPolygon)
            polys.append(current)
        current.AddGeometry(g)
    mem = ogr.GetDriverByName("Memory").CreateDataSource("")
    lyr = mem.CreateLayer("ocean", geom_type=ogr.wkbPolygon)
    for p in polys:
        f = ogr.Feature(lyr.GetLayerDefn())
        f.SetGeometry(p)
        lyr.CreateFeature(f)
    target = gdal.GetDriverByName("MEM").Create("", TILE_PX, TILE_PX, 1, gdal.GDT_Byte)
    res = (maxx - minx) / TILE_PX
    target.SetGeoTransform((minx, res, 0, maxy, 0, -res))
    gdal.PushErrorHandler("CPLQuietErrorHandler")  # warns about each invalid ring
    try:
        gdal.RasterizeLayer(
            target, [1], lyr, burn_values=[1],
            options=["ALL_TOUCHED=TRUE"] if all_touched else [],
        )  # fmt: skip
    finally:
        gdal.PopErrorHandler()
    out = target.GetRasterBand(1).ReadAsArray()
    # A tile that is nothing but sea holds one plain rectangle. Anything else
    # (islands are holes or extra vertices) is not "all sea", however small.
    plain = len(rings) == 1 and len(rings[0]) == 5 and out.all()
    return out, (1.0 if plain else None)


def coarse_kind(xy: tuple[int, int]):
    """A zoom-11 tile judged by its own vector tile: land, sea or shore."""
    x, y = xy
    data = basemap_tile(BASE_ZOOM, x, y)
    touched, _ = rasterize_ocean(data, BASE_ZOOM, x, y, all_touched=True)
    if not touched.any():
        return x, y, "land"
    _, plain = rasterize_ocean(data, BASE_ZOOM, x, y)
    return x, y, ("sea" if plain == 1.0 else "shore")


def mask_tile(xy: tuple[int, int]):
    """Salt-water mask of one zoom-11 tile from its sixteen zoom-13 vector
    tiles: ("land" | "sea", None) when it is all one thing, else
    ("shore", 1024 px mask at zoom-13 resolution)."""
    x, y = xy
    coarse, _ = rasterize_ocean(basemap_tile(BASE_ZOOM, x, y), BASE_ZOOM, x, y)
    k = 2 ** (BASEMAP_MAX_ZOOM - BASE_ZOOM)
    out = np.zeros((TILE_PX * k, TILE_PX * k), np.uint8)
    for j in range(k):
        for i in range(k):
            cx, cy = x * k + i, y * k + j
            child = basemap_tile(BASEMAP_MAX_ZOOM, cx, cy)
            if child is None:
                # No zoom-13 tile: stretch this part of the zoom-11 one
                n = TILE_PX // k
                part = coarse[j * n : (j + 1) * n, i * n : (i + 1) * n]
                m = np.kron(part, np.ones((k, k), np.uint8))
            else:
                m, _ = rasterize_ocean(child, BASEMAP_MAX_ZOOM, cx, cy)
            out[j * TILE_PX : (j + 1) * TILE_PX, i * TILE_PX : (i + 1) * TILE_PX] = m
    if not out.any():
        return x, y, "land", None
    if out.all():
        return x, y, "sea", None
    return x, y, "shore", out


def step_mask() -> None:
    """build/mask13.tif: 1 where the basemap shows salt water, at zoom-13
    resolution, and build/mask_index.json: land / sea / shore per zoom-11 tile."""
    path = BUILD / "mask13.tif"
    ds = create_grid(path, 13, gdal.GDT_Byte)
    band = ds.GetRasterBand(1)
    k = 2 ** (13 - BASE_ZOOM) * TILE_PX
    jobs = [(x, y) for y in COV_YS for x in COV_XS]
    t = time.time()
    with ProcessPoolExecutor(8) as pool:
        # First the zoom-11 vector tiles. They leave out small islands and
        # inlets, so every tile that has sea, or is next to one that has, is
        # then read at zoom 13; only land far from the sea is taken as it is.
        index = {(x, y): kind for x, y, kind in pool.map(coarse_kind, jobs, chunksize=16)}
        fine = [
            (x, y) for x, y in jobs
            if any(index.get((x + i, y + j), "land") != "land" for i in (-1, 0, 1) for j in (-1, 0, 1))
        ]  # fmt: skip
        log(f"  mask: {len(fine)} of {len(jobs)} zoom-11 tiles read at zoom 13")
        for i, (x, y, kind, m) in enumerate(pool.map(mask_tile, fine, chunksize=4)):
            index[(x, y)] = kind
            if kind != "land":
                if m is None:
                    m = np.ones((k, k), np.uint8)
                band.WriteArray(m, (x - COV_XS.start) * k, (y - COV_YS.start) * k)
            if i % 200 == 0:
                log(f"  mask {i}/{len(fine)} ({time.time() - t:.0f} s)")
    ds.FlushCache()
    ds = None
    (BUILD / "mask_index.json").write_text(json.dumps({f"{x}/{y}": v for (x, y), v in index.items()}))
    n = {k: sum(1 for v in index.values() if v == k) for k in ("land", "sea", "shore")}
    log(f"mask: {n} zoom-11 tiles, {time.time() - t:.0f} s")


# ----------------------------------------------------------------------------
# Step: plan. Which zoom-11 tiles get zoom 12, which zoom-12 tiles get zoom 13
# ----------------------------------------------------------------------------


def point_in_polygon(x: float, y: float, poly: list[tuple[float, float]]) -> bool:
    inside = False
    for (x1, y1), (x2, y2) in zip(poly, poly[1:] + poly[:1]):
        if (y1 > y) != (y2 > y) and x < x1 + (y - y1) * (x2 - x1) / (y2 - y1):
            inside = not inside
    return inside


def step_plan() -> None:
    """build/plan.json: detail11 = zoom-11 tiles whose four zoom-12 children
    exist (every tile with land in it); detail12 = zoom-12 tiles on the US
    side that may get zoom-13 children (which of them do is decided when the
    tiles are cut, by choose_zoom13)."""
    index = json.loads((BUILD / "mask_index.json").read_text())
    detail11 = sorted(
        tuple(map(int, key.split("/"))) for key, kind in index.items() if kind != "sea"
    )
    detail12 = []
    for x, y in detail11:
        for cx, cy in [(2 * x + i, 2 * y + j) for j in (0, 1) for i in (0, 1)]:
            w, s, e, n = tile_lnglat_bounds(12, cx, cy)
            if point_in_polygon((w + e) / 2, (s + n) / 2, US_SIDE):
                detail12.append((cx, cy))
    (BUILD / "plan.json").write_text(json.dumps({"detail11": detail11, "detail12": detail12}))
    log(
        f"plan: {len(detail11)} zoom-11 tiles get zoom 12 ({4 * len(detail11)} tiles), "
        f"{len(detail12)} zoom-12 tiles may get zoom 13 ({4 * len(detail12)} tiles)"
    )


def load_plan() -> tuple[list[tuple[int, int]], list[tuple[int, int]]]:
    plan = json.loads((BUILD / "plan.json").read_text())
    return [tuple(t) for t in plan["detail11"]], [tuple(t) for t in plan["detail12"]]


# ----------------------------------------------------------------------------
# Step: bathy. Download the sea-floor sources
# ----------------------------------------------------------------------------

CHUNK = 2048  # pixels per downloaded piece


def source_grid(z: int) -> tuple[float, float, float, int, int]:
    """Origin x, origin y, resolution, width, height of the grid a source of
    zoom z is downloaded on. From zoom 11 it is the coverage grid; below, it
    spans the lowest-zoom tiles so they can be filled beyond the coverage."""
    if z >= BASE_ZOOM:
        ox, oy = grid_origin()
        return ox, oy, grid_res(z), *grid_size(z)
    xs, ys = tile_range(MIN_ZOOM)
    ox, _, _, oy = tile_bounds(MIN_ZOOM, xs.start, ys.start)
    f = 2 ** (z - MIN_ZOOM) * TILE_PX
    return ox, oy, grid_res(z), len(xs) * f, len(ys) * f


def ncei_catalog(where: str) -> tuple[list[int], list[str], tuple[float, float, float, float]]:
    """Raster ids, names and the Web Mercator envelope of a catalog query."""
    from urllib.parse import urlencode

    q = urlencode({
        "where": where, "outFields": "OBJECTID,Name", "returnGeometry": "true",
        "geometry": ",".join(map(str, BOUNDS)), "geometryType": "esriGeometryEnvelope",
        "inSR": 4326, "spatialRel": "esriSpatialRelIntersects", "outSR": 3857, "f": "json",
    })  # fmt: skip
    d = json.loads(http_get(f"{NCEI_URL}/query?{q}"))
    if not d.get("features"):
        raise RuntimeError(f"NCEI catalog: nothing matches {where}: {str(d)[:200]}")
    ids = [f["attributes"]["OBJECTID"] for f in d["features"]]
    names = [f["attributes"]["Name"] for f in d["features"]]
    pts = [p for f in d["features"] for ring in f["geometry"]["rings"] for p in ring]
    xs, ys = [p[0] for p in pts], [p[1] for p in pts]
    return ids, names, (min(xs), min(ys), max(xs), max(ys))


def bathy_chunk_path(name: str, cx: int, cy: int) -> Path:
    return BUILD / "bathy" / name / f"{cx}_{cy}.tif"


def export_chunk(job) -> int:
    """Download one piece of one source. Returns bytes downloaded."""
    from urllib.parse import urlencode

    name, ids, z, cx, cy = job
    path = bathy_chunk_path(name, cx, cy)
    if path.exists():
        return 0
    ox, oy, res, W, H = source_grid(z)
    w, h = min(CHUNK, W - cx * CHUNK), min(CHUNK, H - cy * CHUNK)
    minx, maxy = ox + cx * CHUNK * res, oy - cy * CHUNK * res
    q = urlencode({
        "bbox": f"{minx!r},{maxy - h * res!r},{minx + w * res!r},{maxy!r}",
        "bboxSR": 3857, "imageSR": 3857, "size": f"{w},{h}",
        "format": "tiff", "pixelType": "F32", "noData": NODATA,
        "interpolation": "RSP_BilinearInterpolation",
        "mosaicRule": json.dumps({"mosaicMethod": "esriMosaicLockRaster", "lockRasterIds": ids}),
        "f": "image",
    })  # fmt: skip
    for attempt in range(4):
        data = http_get(f"{NCEI_URL}/exportImage?{q}", timeout=600)
        vsi = f"/vsimem/chunk_{name}_{cx}_{cy}.tif"
        gdal.FileFromMemBuffer(vsi, data)
        try:
            ds = gdal.Open(vsi)
            ok = (ds.RasterXSize, ds.RasterYSize) == (w, h)
            ds.GetRasterBand(1).ReadAsArray(0, 0, 8, 8)
            ds = None
        except RuntimeError:
            ok = False
        finally:
            gdal.Unlink(vsi)
        if ok:
            path.parent.mkdir(parents=True, exist_ok=True)
            tmp = path.with_suffix(".tmp")
            tmp.write_bytes(data)
            tmp.rename(path)
            return len(data)
        time.sleep(10 * (attempt + 1))
    raise RuntimeError(f"bathy {name} {cx},{cy}: no usable image: {data[:200]!r}")


def step_bathy() -> None:
    """build/bathy/<source>/<cx>_<cy>.tif, and build/bathy/catalog.json."""
    index = json.loads((BUILD / "mask_index.json").read_text())
    jobs, catalog = [], {}
    for name, where, z, offset in BATHY_SOURCES:
        ids, names, env = ncei_catalog(where)
        ox, oy, res, W, H = source_grid(z)
        chunks = []
        for cy in range(math.ceil(H / CHUNK)):
            for cx in range(math.ceil(W / CHUNK)):
                minx, maxy = ox + cx * CHUNK * res, oy - cy * CHUNK * res
                maxx, miny = minx + CHUNK * res, maxy - CHUNK * res
                if maxx <= env[0] or minx >= env[2] or maxy <= env[1] or miny >= env[3]:
                    continue
                if z >= BASE_ZOOM:
                    # Skip pieces without any sea: land comes from elsewhere
                    n = CHUNK // (TILE_PX * 2 ** (z - BASE_ZOOM))
                    if not any(
                        index.get(f"{COV_XS.start + cx * n + i}/{COV_YS.start + cy * n + j}", "land")
                        != "land"
                        for j in range(n)
                        for i in range(n)
                    ):
                        continue
                chunks.append((cx, cy))
                jobs.append((name, ids, z, cx, cy))
        catalog[name] = {
            "where": where, "ids": ids, "names": names, "zoom": z,
            "offset": offset, "chunks": chunks,
        }  # fmt: skip
        log(f"  {name}: {len(ids)} raster(s), {len(chunks)} piece(s) at zoom {z}")
    (BUILD / "bathy").mkdir(exist_ok=True)
    (BUILD / "bathy" / "catalog.json").write_text(json.dumps(catalog))
    t, total = time.time(), 0
    with ThreadPoolExecutor(4) as pool:
        for i, n in enumerate(pool.map(export_chunk, jobs)):
            total += n
            if i % 20 == 0:
                log(f"  bathy {i}/{len(jobs)} {total / 1e6:.0f} MB ({time.time() - t:.0f} s)")
    log(f"bathy: {len(jobs)} pieces, {total / 1e6:.0f} MB downloaded")


_catalog = None


def read_bathy(name: str, x0: int, y0: int, w: int, h: int) -> np.ndarray:
    """A window of one source on its own grid, in metres relative to
    (roughly) NAVD 88; NaN where the source has nothing."""
    global _catalog
    if _catalog is None:
        _catalog = json.loads((BUILD / "bathy" / "catalog.json").read_text())
    src = _catalog[name]
    have = {tuple(c) for c in src["chunks"]}
    out = np.full((h, w), np.nan, np.float32)
    for cy in range(max(y0, 0) // CHUNK, (y0 + h - 1) // CHUNK + 1):
        for cx in range(max(x0, 0) // CHUNK, (x0 + w - 1) // CHUNK + 1):
            if (cx, cy) not in have:
                continue
            ds = gdal.Open(str(bathy_chunk_path(name, cx, cy)))
            # Window in chunk pixels, clipped to the chunk
            ax0, ay0 = max(x0 - cx * CHUNK, 0), max(y0 - cy * CHUNK, 0)
            ax1 = min(x0 + w - cx * CHUNK, ds.RasterXSize)
            ay1 = min(y0 + h - cy * CHUNK, ds.RasterYSize)
            if ax1 <= ax0 or ay1 <= ay0:
                continue
            a = ds.GetRasterBand(1).ReadAsArray(ax0, ay0, ax1 - ax0, ay1 - ay0).astype(np.float32)
            a[~np.isfinite(a) | (a < -12000) | (a > 9000)] = np.nan
            ox, oy = cx * CHUNK + ax0 - x0, cy * CHUNK + ay0 - y0
            out[oy : oy + a.shape[0], ox : ox + a.shape[1]] = a + src["offset"]
    return out


# ----------------------------------------------------------------------------
# Step: land. 3DEP and MRDEM, read remotely as Cloud-Optimized GeoTIFFs
# ----------------------------------------------------------------------------


def dep3_exists(lat: int, lon: int) -> str | None:
    url = "/vsicurl/" + DEP3_URL.format(lat=lat, lon=lon)
    try:
        gdal.Open(url)
        return url
    except RuntimeError:
        return None  # no 3DEP tile here (ocean or Canada)


def dep3_sources() -> list[str]:
    """3DEP 1x1 degree tiles covering BOUNDS that exist."""
    west, south, east, north = BOUNDS
    urls = []
    # A tile named nYYwXXX covers latitudes YY-1..YY and longitudes -XXX..-XXX+1
    for lat in range(math.floor(south) + 1, math.ceil(north) + 1):
        for lon in range(math.ceil(-east), math.ceil(-west) + 1):
            url = dep3_exists(lat, lon)
            if url:
                urls.append(url)
    return urls


def build_mosaic(path: Path) -> None:
    """Both land sources as one Web Mercator raster at zoom-11 resolution.
    3DEP wins where both have data."""
    sources = ["/vsicurl/" + MRDEM_URL] + dep3_sources()  # later sources win
    log(f"mosaic: {len(sources)} sources ({len(sources) - 1} 3DEP tiles + MRDEM)")
    ox, oy = grid_origin()
    w, h = grid_size(BASE_ZOOM)
    res = grid_res(BASE_ZOOM)
    gdal.Warp(
        str(path),
        sources,
        options=gdal.WarpOptions(
            dstSRS="EPSG:3857",
            outputBounds=(ox, oy - h * res, ox + w * res, oy),
            xRes=res,
            yRes=res,
            resampleAlg="average",
            outputType=gdal.GDT_Float32,
            dstNodata=NODATA,
            multithread=True,
            warpOptions=["NUM_THREADS=ALL_CPUS"],
            creationOptions=["TILED=YES", "COMPRESS=DEFLATE", "PREDICTOR=3", "BIGTIFF=IF_SAFER"],
        ),
    )


def land13_path(x: int, y: int) -> Path:
    return BUILD / "land13" / f"{x}_{y}.tif"


def land13_tile(job) -> int:
    """Land for one zoom-11 tile at zoom-13 resolution (1024 px)."""
    x, y, dep3 = job
    path = land13_path(x, y)
    if path.exists():
        return 0
    minx, miny, maxx, maxy = tile_bounds(BASE_ZOOM, x, y)
    n = TILE_PX * 4
    mem = gdal.GetDriverByName("MEM").Create("", n, n, 1, gdal.GDT_Float32)
    res = (maxx - minx) / n
    mem.SetGeoTransform((minx, res, 0, maxy, 0, -res))
    mem.SetProjection(SRS_3857)
    band = mem.GetRasterBand(1)
    band.SetNoDataValue(NODATA)
    band.Fill(NODATA)
    _, _, _, north = tile_lnglat_bounds(BASE_ZOOM, x, y)
    if north > 48.0:
        # 30 m data stretched to ~13 m pixels: interpolate smoothly
        gdal.Warp(mem, "/vsicurl/" + MRDEM_URL, resampleAlg="cubic")
    if dep3:
        # ~7 x 10 m data onto ~13 m pixels: average, and it wins over MRDEM
        gdal.Warp(mem, dep3, resampleAlg="average")
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = str(path.with_suffix(".tmp.tif"))
    gdal.GetDriverByName("GTiff").CreateCopy(
        tmp, mem, options=["TILED=YES", "COMPRESS=DEFLATE", "PREDICTOR=3", "ZLEVEL=1"]
    )
    os.rename(tmp, path)
    return 1


def step_land() -> None:
    mosaic = BUILD / "mosaic.tif"
    if not mosaic.exists():
        build_mosaic(mosaic)
    detail11, _ = load_plan()
    # Which 3DEP tiles exist, for the 1-degree squares the detail tiles touch
    squares = {}
    jobs = []
    for x, y in detail11:
        w, s, e, n = tile_lnglat_bounds(BASE_ZOOM, x, y)
        urls = []
        for lat in range(math.floor(s) + 1, math.ceil(n) + 1):
            for lon in range(math.ceil(-e), math.ceil(-w) + 1):
                if (lat, lon) not in squares:
                    squares[(lat, lon)] = dep3_exists(lat, lon)
                if squares[(lat, lon)]:
                    urls.append(squares[(lat, lon)])
        jobs.append((x, y, urls))
    t = time.time()
    with ProcessPoolExecutor(6) as pool:
        for i, _ in enumerate(pool.map(land13_tile, jobs)):
            if i % 25 == 0:
                log(f"  land13 {i}/{len(jobs)} ({time.time() - t:.0f} s)")


def read_land13(x0: int, y0: int, w: int, h: int) -> np.ndarray:
    """A window of the zoom-13 land grid, pieced together from the per-tile
    files; NODATA where no detail tile was built."""
    n = TILE_PX * 4
    out = np.full((h, w), NODATA, np.float32)
    for ty in range(y0 // n, (y0 + h - 1) // n + 1):
        for tx in range(x0 // n, (x0 + w - 1) // n + 1):
            path = land13_path(COV_XS.start + tx, COV_YS.start + ty)
            if not path.exists():
                continue
            ax0, ay0 = max(x0 - tx * n, 0), max(y0 - ty * n, 0)
            ax1, ay1 = min(x0 + w - tx * n, n), min(y0 + h - ty * n, n)
            ds = gdal.Open(str(path))
            a = ds.GetRasterBand(1).ReadAsArray(ax0, ay0, ax1 - ax0, ay1 - ay0)
            ox, oy = tx * n + ax0 - x0, ty * n + ay0 - y0
            out[oy : oy + a.shape[0], ox : ox + a.shape[1]] = a
    return out


# ----------------------------------------------------------------------------
# Step: compose. One continuous, cleaned raster per zoom
# ----------------------------------------------------------------------------

# Cleaning parameters per zoom: despike window (pixels) and threshold (m),
# land smoothing (Gaussian sigma in pixels, and the most it may change a
# height by, in metres), and underwater smoothing (sigma in pixels): light in
# the shallows so that the shore zone keeps its shape, stronger (about 100 m
# on the ground) below SEA_DEEP_M, where the sources show survey patches and
# track lines and the effect is meant to be soft anyway.
CLEAN = {
    11: dict(window=5, spike_m=10.0, land_sigma=0.7, land_cap_m=1.0, sea_sigma=(1.0, 2.0)),
    13: dict(window=7, spike_m=6.0, land_sigma=1.0, land_cap_m=0.75, sea_sigma=(2.5, 8.0)),
}
SEA_DEEP_M = 20.0
SPIKE_MAD = 6.0  # a spike is also this many local median deviations out


def mean2x2(a: np.ndarray) -> np.ndarray:
    h, w = a.shape
    return a.reshape(h // 2, 2, w // 2, 2).mean(axis=(1, 3))


def zoom_in(a: np.ndarray, f: int, order: int) -> np.ndarray:
    """Enlarge by a whole factor, keeping pixel areas aligned."""
    return ndimage.zoom(a, f, order=order, mode="nearest", grid_mode=True)


def feather_over(base: np.ndarray, src: np.ndarray, feather_px: float) -> np.ndarray:
    """Lay `src` (NaN where empty) over `base`, fading it in over feather_px
    from the edge of its data so that no step shows at the join."""
    valid = np.isfinite(src)
    if not valid.any():
        return base
    if valid.all():
        return src.copy()
    w = np.clip(ndimage.distance_transform_edt(valid) / feather_px, 0, 1).astype(np.float32)
    w = w * w * (3 - 2 * w)
    return base * (1 - w) + np.where(valid, src, 0) * w


def despike(h: np.ndarray, ok: np.ndarray, window: int, spike_m: float):
    """Replace pixels that stand far out of their neighbourhood by its median.

    A pixel is a spike when it differs from the window's median by more than
    spike_m, by more than SPIKE_MAD times the window's median deviation, and
    by more than the whole relief of the (median-smoothed) window. The last
    two keep real summits and ridges. Only where the whole window is land with
    data, so that the shore and small islands are left alone.
    """
    med = ndimage.median_filter(h, window)
    dev = np.abs(h - med)
    mad = ndimage.median_filter(dev, window)
    relief = ndimage.maximum_filter(med, window) - ndimage.minimum_filter(med, window)
    whole = ndimage.minimum_filter(ok.astype(np.uint8), window) == 1
    spike = whole & (dev > spike_m) & (dev > SPIKE_MAD * mad) & (dev > relief)
    out = h.copy()
    out[spike] = med[spike]
    return out, int(spike.sum())


def masked_gauss(a: np.ndarray, mask: np.ndarray, sigma: float) -> np.ndarray:
    """Gaussian blur of `a` using only pixels in `mask` (so land and sea do
    not bleed into each other). Only meaningful inside the mask."""
    m = mask.astype(np.float32)
    num = ndimage.gaussian_filter(np.where(mask, a, 0).astype(np.float32), sigma, truncate=3)
    den = ndimage.gaussian_filter(m, sigma, truncate=3)
    return num / np.maximum(den, 1e-6)


def combine(land, sea, bathy, z: int):
    """Heights for one window: cleaned land where the basemap shows land,
    smoothed sea floor where it shows salt water, and the sign rule.

    land   land DEM, NODATA where it has none
    sea    bool, the basemap's salt water
    bathy  blended sea-floor sources (which include their own land heights)
    Returns the heights and the number of spikes removed. Every operation is
    local, so neighbouring windows with enough overlap agree exactly.
    """
    p = CLEAN[z]
    ok = ~sea & (land > -50)  # nothing here is on land below sea level
    h = np.where(ok, land, 0).astype(np.float32)
    spikes = 0
    for _ in range(3):  # removing one spike can uncover its neighbour
        h, n = despike(h, ok, p["window"], p["spike_m"])
        spikes += n
        if n == 0:
            break
    # Land the DEM has nothing for: the sea-floor sources' own land surface
    h = np.where(~sea & ~ok, bathy, h)
    h = np.maximum(h, LAND_MIN_M)
    smooth = masked_gauss(h, ~sea, p["land_sigma"])
    h = np.maximum(h + np.clip(smooth - h, -p["land_cap_m"], p["land_cap_m"]), LAND_MIN_M)
    # Sea: never above SEA_MAX_M, whatever the source says (tidal flats)
    floor = np.minimum(bathy, SEA_MAX_M)
    light = masked_gauss(floor, sea, p["sea_sigma"][0])
    strong = masked_gauss(floor, sea, p["sea_sigma"][1])
    t = np.clip(-light / SEA_DEEP_M, 0, 1)
    floor = np.minimum(light * (1 - t) + strong * t, SEA_MAX_M)
    return np.where(sea, floor, h).astype(np.float32), spikes


def reduce_half(h: np.ndarray, frac: np.ndarray):
    """The next lower zoom. `frac` is each pixel's salt-water fraction. A
    parent pixel is sea when at least half of it is, and takes the mean of its
    children of the same kind, so the shore stays a clean sign change."""
    pf = mean2x2(frac)
    child_sea = frac >= 0.5
    n_sea = mean2x2(child_sea.astype(np.float32)) * 4
    sea_sum = mean2x2(np.where(child_sea, h, 0)) * 4
    land_sum = mean2x2(np.where(child_sea, 0, h)) * 4
    sea = pf >= 0.5
    out = np.where(
        sea,
        np.where(n_sea > 0, sea_sum / np.maximum(n_sea, 1), SEA_MAX_M),
        np.where(n_sea < 4, land_sum / np.maximum(4 - n_sea, 1), LAND_MIN_M),
    )
    out = np.where(sea, np.minimum(out, SEA_MAX_M), np.maximum(out, LAND_MIN_M))
    return out.astype(np.float32), pf.astype(np.float32)


def feather_px(z: int) -> float:
    return FEATHER_M / ground_m_per_px(z)


_etopo = None


def etopo_window(z: int, minx: float, maxy: float, w: int, h: int) -> np.ndarray:
    """ETOPO stretched (cubic) onto a window of a zoom z >= 8 pixel grid whose
    top-left corner is at (minx, maxy) in Web Mercator metres."""
    global _etopo
    ez = BATHY_SOURCES[0][2]
    ox, oy, res, W, H = source_grid(ez)
    if _etopo is None:
        _etopo = read_bathy("etopo", 0, 0, W, H)
    f = 2 ** (z - ez)
    x0 = round((minx - ox) / (res / f))
    y0 = round((oy - maxy) / (res / f))
    pad = 3
    cx0, cy0 = x0 // f - pad, y0 // f - pad
    cx1, cy1 = -(-(x0 + w) // f) + pad, -(-(y0 + h) // f) + pad
    ys = np.clip(np.arange(cy0, cy1), 0, H - 1)
    xs = np.clip(np.arange(cx0, cx1), 0, W - 1)
    coarse = _etopo[np.ix_(ys, xs)]
    fine = zoom_in(coarse, f, 3) if f > 1 else coarse
    return fine[y0 - cy0 * f : y0 - cy0 * f + h, x0 - cx0 * f : x0 - cx0 * f + w]


def bathy11_window(x0: int, y0: int, w: int, h: int) -> np.ndarray:
    """Blended sea floor on the zoom-11 grid (the window should include a
    margin of feather_px(11) around what is used)."""
    ox, oy = grid_origin()
    r = grid_res(BASE_ZOOM)
    out = etopo_window(BASE_ZOOM, ox + x0 * r, oy - y0 * r, w, h)
    for name, _, z, _ in BATHY_SOURCES[1:]:
        if z == BASE_ZOOM:
            src = read_bathy(name, x0, y0, w, h)
        else:
            src = mean2x2(read_bathy(name, 2 * x0, 2 * y0, 2 * w, 2 * h))  # NaN if any is
        out = feather_over(out, src, feather_px(BASE_ZOOM))
    return out


def outside_bounds(z: int, x0: int, y0: int, w: int, h: int) -> np.ndarray:
    """Pixels of a window of the zoom-z grid that lie outside BOUNDS. The
    tiles reach a little beyond the bounds, the basemap does not: out there
    the sign of the elevation data decides what is sea."""
    ox, oy = grid_origin()
    r = grid_res(z)
    west, south = lnglat_to_merc(BOUNDS[0], BOUNDS[1])
    east, north = lnglat_to_merc(BOUNDS[2], BOUNDS[3])
    xs = ox + (x0 + np.arange(w) + 0.5) * r
    ys = oy - (y0 + np.arange(h) + 0.5) * r
    return ((ys > north) | (ys < south))[:, None] | ((xs < west) | (xs > east))[None, :]


B11_HALO = 64
BLOCK = 2048


def b11_block(job):
    bx, by = job
    W, H = grid_size(BASE_ZOOM)
    x0, y0 = bx * BLOCK, by * BLOCK
    w, h = min(BLOCK, W - x0), min(BLOCK, H - y0)
    m = B11_HALO
    a = bathy11_window(x0 - m, y0 - m, w + 2 * m, h + 2 * m)
    return x0, y0, a[m:-m, m:-m].astype(np.float32)


H11_HALO = 32


def h11_block(job):
    bx, by = job
    W, H = grid_size(BASE_ZOOM)
    x0, y0 = bx * BLOCK, by * BLOCK
    w, h = min(BLOCK, W - x0), min(BLOCK, H - y0)
    m = H11_HALO
    win = (x0 - m, y0 - m, w + 2 * m, h + 2 * m)
    land = read_raster(BUILD / "mosaic.tif", *win, NODATA)
    bathy = read_raster(BUILD / "b11.tif", *win, 0)
    mask = read_raster(BUILD / "mask13.tif", *(4 * v for v in win), 0)
    count = mask.reshape(win[3], 4, win[2], 4).sum(axis=(1, 3)).astype(np.uint8)
    del mask
    count = np.where(outside_bounds(BASE_ZOOM, *win), np.where(bathy < 0, 16, 0), count).astype(np.uint8)
    out, spikes = combine(land, count >= 8, bathy, BASE_ZOOM)
    return x0, y0, out[m:-m, m:-m], count[m:-m, m:-m], spikes


H13_HALO = 48


def h13_tile(xy):
    """One detail zoom-11 tile at zoom 13 (1024 px) and zoom 12 (512 px)."""
    x, y = xy
    n = TILE_PX * 4
    m = H13_HALO
    x0, y0 = (x - COV_XS.start) * n - m, (y - COV_YS.start) * n - m
    size = n + 2 * m
    land = read_land13(x0, y0, size, size)
    sea = read_raster(BUILD / "mask13.tif", x0, y0, size, size, 0) == 1

    # Sea floor: the zoom-11 blend stretched to zoom 12, the sources that have
    # zoom-12 detail feathered over it, and that stretched to zoom 13
    m12 = m // 2 + 104  # room for the feather (96 px at zoom 12)
    bx0, by0 = (x - COV_XS.start) * n // 2 - m12, (y - COV_YS.start) * n // 2 - m12
    bsize = n // 2 + 2 * m12
    b11 = read_raster(BUILD / "b11.tif", bx0 // 2, by0 // 2, bsize // 2, bsize // 2, 0)
    b12 = zoom_in(b11, 2, 1)
    for name, _, z, _ in BATHY_SOURCES[1:]:
        if z == 12:
            b12 = feather_over(b12, read_bathy(name, bx0, by0, bsize, bsize), feather_px(12))
    keep = m12 - m // 2
    bathy = zoom_in(b12[keep:-keep, keep:-keep], 2, 1)

    sea = np.where(outside_bounds(13, x0, y0, size, size), bathy < 0, sea)
    h13, spikes = combine(land, sea, bathy, 13)
    h13 = h13[m:-m, m:-m]
    h12, _ = reduce_half(h13, sea[m:-m, m:-m].astype(np.float32))
    return x, y, h13, h12, spikes


def low_zoom_base(z: int) -> tuple[np.ndarray, np.ndarray]:
    """Heights and sea fraction for all tiles of a zoom below 11, from ETOPO
    alone: what the area beyond the coverage is filled with."""
    ez = BATHY_SOURCES[0][2]
    xs, ys = tile_range(z)
    minx, _, _, maxy = tile_bounds(z, xs.start, ys.start)
    if z >= ez:
        h = etopo_window(z, minx, maxy, len(xs) * TILE_PX, len(ys) * TILE_PX).copy()
        sea = h < 0
        h = np.where(sea, np.minimum(h, SEA_MAX_M), np.maximum(h, LAND_MIN_M))
        return h.astype(np.float32), sea.astype(np.float32)
    # Below ETOPO's zoom: halve the next zoom's base (its tiles cover ours)
    ch, cf = low_zoom_base(z + 1)
    cxs, cys = tile_range(z + 1)
    ox, oy = (2 * xs.start - cxs.start) * TILE_PX, (2 * ys.start - cys.start) * TILE_PX
    bh = np.full((len(ys) * 2 * TILE_PX, len(xs) * 2 * TILE_PX), SEA_MAX_M, np.float32)
    bf = np.ones_like(bh)
    yy, xx = slice(max(-oy, 0), max(-oy, 0) + ch.shape[0]), slice(max(-ox, 0), max(-ox, 0) + ch.shape[1])
    sy, sx = slice(max(oy, 0), max(oy, 0) + bh.shape[0]), slice(max(ox, 0), max(ox, 0) + bh.shape[1])
    part_h, part_f = ch[sy, sx], cf[sy, sx]
    bh[yy, xx][: part_h.shape[0], : part_h.shape[1]] = part_h
    bf[yy, xx][: part_f.shape[0], : part_f.shape[1]] = part_f
    return reduce_half(bh, bf)


def step_compose() -> None:
    detail11, _ = load_plan()
    W, H = grid_size(BASE_ZOOM)
    blocks = [(bx, by) for by in range(math.ceil(H / BLOCK)) for bx in range(math.ceil(W / BLOCK))]

    t = time.time()
    ds = create_grid(BUILD / "b11.tif", BASE_ZOOM)
    with ProcessPoolExecutor(5) as pool:
        for x0, y0, a in pool.map(b11_block, blocks):
            ds.GetRasterBand(1).WriteArray(a, x0, y0)
    ds = None
    log(f"compose: sea floor blended at zoom 11 ({time.time() - t:.0f} s)")

    t = time.time()
    ds = create_grid(BUILD / "h11.tif", BASE_ZOOM)
    fds = create_grid(BUILD / "f11.tif", BASE_ZOOM, gdal.GDT_Byte)
    spikes = 0
    with ProcessPoolExecutor(5) as pool:
        for x0, y0, a, count, n in pool.map(h11_block, blocks):
            ds.GetRasterBand(1).WriteArray(a, x0, y0)
            fds.GetRasterBand(1).WriteArray(count, x0, y0)
            spikes += n
    ds = fds = None
    log(f"compose: zoom 11, {spikes} spike pixels replaced ({time.time() - t:.0f} s)")

    t = time.time()
    ds13 = create_grid(BUILD / "h13.tif", 13, nodata=NODATA)
    ds12 = create_grid(BUILD / "h12.tif", 12, nodata=NODATA)
    spikes = 0
    with ProcessPoolExecutor(6) as pool:
        for i, (x, y, h13, h12, n) in enumerate(pool.map(h13_tile, detail11)):
            px, py = x - COV_XS.start, y - COV_YS.start
            ds13.GetRasterBand(1).WriteArray(h13, px * 1024, py * 1024)
            ds12.GetRasterBand(1).WriteArray(h12, px * 512, py * 512)
            spikes += n
            if i % 50 == 0:
                log(f"  detail {i}/{len(detail11)} ({time.time() - t:.0f} s)")
    ds13 = ds12 = None
    log(f"compose: zooms 12-13, {spikes} spike pixels replaced ({time.time() - t:.0f} s)")

    # Zooms 10 down to 5: halve the zoom above; beyond the coverage, ETOPO
    t = time.time()
    hds, fds = gdal.Open(str(BUILD / "h11.tif")), gdal.Open(str(BUILD / "f11.tif"))
    hb, fb = hds.GetRasterBand(1), fds.GetRasterBand(1)
    child_xs, child_ys = COV_XS, COV_YS
    child = None  # (heights, sea fraction) of the zoom above, once in memory
    for z in range(BASE_ZOOM - 1, MIN_ZOOM - 1, -1):
        xs, ys = tile_range(z)
        h, f = low_zoom_base(z)
        ox, oy = (child_xs.start - 2 * xs.start) * TILE_PX // 2, (child_ys.start - 2 * ys.start) * TILE_PX // 2
        cw, chh = len(child_xs) * TILE_PX, len(child_ys) * TILE_PX
        # Children that pair up into whole parent pixels (tile-aligned, so
        # only a leading or trailing odd tile is left out and stays ETOPO)
        skip_x, skip_y = (child_xs.start % 2) * TILE_PX, (child_ys.start % 2) * TILE_PX
        use_w = (cw - skip_x) // (2 * TILE_PX) * 2 * TILE_PX
        use_h = (chh - skip_y) // (2 * TILE_PX) * 2 * TILE_PX
        px0, py0 = ox + skip_x // 2, oy + skip_y // 2
        strip = 2048
        for r in range(0, use_h, strip):
            rows = min(strip, use_h - r)
            if child is None:
                ch = hb.ReadAsArray(skip_x, skip_y + r, use_w, rows)
                cf = fb.ReadAsArray(skip_x, skip_y + r, use_w, rows).astype(np.float32) / 16
            else:
                ch = child[0][skip_y + r : skip_y + r + rows, skip_x : skip_x + use_w]
                cf = child[1][skip_y + r : skip_y + r + rows, skip_x : skip_x + use_w]
            rh, rf = reduce_half(ch, cf)
            h[py0 + r // 2 : py0 + (r + rows) // 2, px0 : px0 + use_w // 2] = rh
            f[py0 + r // 2 : py0 + (r + rows) // 2, px0 : px0 + use_w // 2] = rf
        np.save(BUILD / f"h{z}.npy", h)
        child, child_xs, child_ys = (h, f), xs, ys
    log(f"compose: zooms {MIN_ZOOM}-{BASE_ZOOM - 1} ({time.time() - t:.0f} s)")


# ----------------------------------------------------------------------------
# Step: tiles. Cut the tiles, write the manifest, check the size
# ----------------------------------------------------------------------------

ATTRIBUTION = [
    {
        "name": "USGS 3D Elevation Program (3DEP), 1/3 arc-second DEM",
        "url": "https://www.usgs.gov/3d-elevation-program",
        "licence": "Public domain (US Government work)",
    },
    {
        "name": "Natural Resources Canada, MRDEM-30",
        "url": "https://open.canada.ca/data/en/dataset/18752265-bda3-498c-a4ba-9dfe68cb98da",
        "licence": "Open Government Licence - Canada",
    },
    {
        "name": "NOAA National Centers for Environmental Information: coastal digital "
        "elevation models (CUDEM 1/9 arc-second tiles; Puget Sound, Port Townsend, "
        "Strait of Juan de Fuca, San Juan Islands, Central Washington, La Push, Taholah, "
        "Astoria, Garibaldi, Central Oregon, Port Orford, Port Alberni and Barkley Sound DEMs; British Columbia 3 "
        "arc-second bathymetric DEM)",
        "url": "https://www.ncei.noaa.gov/products/coastal-elevation-models",
        "licence": "Not subject to copyright protection within the United States. "
        "Not to be used for navigation.",
    },
    {
        "name": "NOAA National Centers for Environmental Information, ETOPO 2022 "
        "15 arc-second Global Relief Model",
        "url": "https://doi.org/10.25921/fd45-gt74",
        "licence": "CC0-1.0. Not to be used for navigation.",
    },
    {
        "name": "OpenStreetMap contributors (the coastline that separates land from sea)",
        "url": "https://www.openstreetmap.org/copyright",
        "licence": "ODbL 1.0",
    },
]


def encode_hq16(h: np.ndarray) -> bytes:
    """One tile in the `hq16` encoding (see README.md): heights in steps of
    HEIGHT_STEP_M, stored as the grid's 2-D difference (each value minus its
    left and upper neighbours plus its upper-left one, zero beyond the edges),
    zigzagged to unsigned, split into byte planes, low bytes first, and
    deflated (zlib). Smooth ground leaves small differences, which the planes
    and deflate pack tightly; a reader gets the heights back with two running
    sums."""
    q = np.round(h.astype(np.float64) / HEIGHT_STEP_M).astype(np.int64)
    r = q.copy()
    r[:, 1:] -= q[:, :-1]
    r[1:, :] -= q[:-1, :]
    r[1:, 1:] += q[:-1, :-1]
    z = (r << 1) ^ (r >> 63)  # zigzag: 0, -1, 1, -2, ... -> 0, 1, 2, 3, ...
    planes = 2 if z.max() < 1 << 16 else 3
    if z.max() >= 1 << 24:
        raise ValueError("height differences too large for hq16")
    header = b"HQ" + bytes([1, planes]) + struct.pack("<HH", h.shape[1], round(HEIGHT_STEP_M * 1000))
    body = b"".join(((z >> (8 * k)) & 255).astype(np.uint8).tobytes() for k in range(planes))
    return zlib.compress(header + body, 9)


def decode_hq16(data: bytes) -> np.ndarray:
    """Heights (metres) of an hq16 tile; the inverse of encode_hq16."""
    raw = zlib.decompress(data)
    if raw[:2] != b"HQ" or raw[2] != 1:
        raise ValueError("not an hq16 tile")
    planes = raw[3]
    size, step_mm = struct.unpack("<HH", raw[4:8])
    n = size * size
    z = np.zeros(n, np.int64)
    for k in range(planes):
        z |= np.frombuffer(raw, np.uint8, n, 8 + k * n).astype(np.int64) << (8 * k)
    r = (z >> 1) ^ -(z & 1)
    q = r.reshape(size, size).cumsum(axis=0).cumsum(axis=1)
    return q * (step_mm / 1000)


def tile_class(h: np.ndarray) -> str:
    """L: no sea in it, W: nothing but sea, S: both (a shore tile)."""
    sea = h < 0
    return "W" if sea.all() else ("S" if sea.any() else "L")


_sources: dict = {}


def tile_heights(z: int, x: int, y: int) -> np.ndarray:
    """One tile's 256 x 256 heights, cut from its zoom's raster."""
    if z < BASE_ZOOM:
        if z not in _sources:
            _sources[z] = np.load(BUILD / f"h{z}.npy", mmap_mode="r")
        xs, ys = tile_range(z)
        px, py = (x - xs.start) * TILE_PX, (y - ys.start) * TILE_PX
        return np.array(_sources[z][py : py + TILE_PX, px : px + TILE_PX])
    if z not in _sources:
        _sources[z] = gdal.Open(str(BUILD / f"h{z}.tif"))
    f = 2 ** (z - BASE_ZOOM)
    px, py = (x - COV_XS.start * f) * TILE_PX, (y - COV_YS.start * f) * TILE_PX
    return _sources[z].GetRasterBand(1).ReadAsArray(px, py, TILE_PX, TILE_PX)


def tile_path(out_dir: str | Path, z: int, x: int, y: int) -> Path:
    return Path(out_dir) / str(z) / str(x) / f"{y}.{TILE_EXT}"


def write_tile(out_dir: str, z: int, x: int, y: int) -> tuple[int, int, int, str, int]:
    h = tile_heights(z, x, y)
    if (h <= NODATA + 1).any():
        raise RuntimeError(f"tile {z}/{x}/{y} has no data")
    data = encode_hq16(h)
    path = tile_path(out_dir, z, x, y)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    return z, x, y, tile_class(h), len(data)


def cut_tile(job) -> tuple[int, int, int, str, int]:
    return write_tile(*job)


def zoom13_candidate(job):
    """Write the four zoom-13 children of one zoom-12 tile, and measure what
    they add: the summed height difference (metres) between them and the
    zoom-12 tile enlarged smoothly, over land. Sea pixels are left out: the
    land mesh is flat there, and the sea floor is not drawn past zoom 12."""
    out_dir, x, y = job
    enlarged = zoom_in(tile_heights(12, x, y).astype(np.float32), 2, 1)
    gain, shore, tiles = 0.0, False, []
    for j in (0, 1):
        for i in (0, 1):
            cx, cy = 2 * x + i, 2 * y + j
            h = tile_heights(13, cx, cy)
            part = enlarged[j * TILE_PX : (j + 1) * TILE_PX, i * TILE_PX : (i + 1) * TILE_PX]
            land = h > 0
            gain += float(np.abs(h - part)[land].sum())
            tiles.append(write_tile(out_dir, 13, cx, cy))
            shore |= tiles[-1][3] == "S"
    return x, y, gain * (SHORE_WEIGHT if shore else 1), tiles


def plan_tiles() -> dict[int, set[tuple[int, int]]]:
    """Which tiles exist up to zoom 12. The rule, so that a client can walk it
    as a quadtree: inside the area, a tile has either all of its children or
    none.

    - Zooms 5-9: every tile that intersects BOUNDS.
    - Zooms 10-11: the children of every tile that is not open ocean. Open
      ocean is a tile with nothing but sea in it or in the eight tiles around
      it; there is no detail to add there, so it stops at zoom 9 or 10.
    - Zoom 12: the children of every zoom-11 tile with land in it.
    - Zoom 13 is chosen when the tiles are cut (choose_zoom13).
    """
    detail11, _ = load_plan()
    exists = {z: {(x, y) for x in tile_range(z)[0] for y in tile_range(z)[1]}
              for z in range(MIN_ZOOM, OCEAN_ZOOM + 1)}  # fmt: skip
    for z in range(OCEAN_ZOOM + 1, BASE_ZOOM + 1):
        p = z - 1
        xs, ys = tile_range(p)
        has_land = {t: tile_class(tile_heights(p, *t)) != "W" for t in exists[p]}
        exists[z] = set()
        zx, zy = tile_range(z)
        for (x, y), land in has_land.items():
            near = land or any(
                has_land.get((x + i, y + j), False) for i in (-1, 0, 1) for j in (-1, 0, 1)
            )
            if near:
                exists[z] |= {
                    (2 * x + i, 2 * y + j)
                    for i in (0, 1) for j in (0, 1)
                    if 2 * x + i in zx and 2 * y + j in zy
                }  # fmt: skip
    for z, x, y in KEEP_TILES:
        while z > OCEAN_ZOOM:  # the tile, its siblings, and the same for its parents
            x, y, z = x // 2, y // 2, z - 1
            zx, zy = tile_range(z + 1)
            exists[z + 1] |= {
                (2 * x + i, 2 * y + j)
                for i in (0, 1) for j in (0, 1)
                if 2 * x + i in zx and 2 * y + j in zy
            }  # fmt: skip
    # The plan's tiles come from the basemap's mask. Its shore tiles all stay
    # (at zoom 11 a small island may round away to sea), but it takes
    # anything beyond its own edge for land: those stay only if they have
    # land in them.
    kinds = json.loads((BUILD / "mask_index.json").read_text())
    land11 = [
        t for t in detail11
        if t in exists[11]
        and (kinds.get(f"{t[0]}/{t[1]}") == "shore" or tile_class(tile_heights(11, *t)) != "W")
    ]  # fmt: skip
    exists[12] = {(2 * x + i, 2 * y + j) for x, y in land11 for i in (0, 1) for j in (0, 1)}
    # Close the rasters read here: worker processes forked later must open
    # their own, or they read through this process's file position
    for z in [z for z in _sources if z >= BASE_ZOOM]:
        del _sources[z]
    return exists


def choose_zoom13(results, room: int):
    """The zoom-12 tiles whose children are published: the most detail added
    per byte first, until the bytes left in the budget (`room`) run out."""
    ranked = sorted(results, key=lambda r: r[2] / sum(t[4] for t in r[3]), reverse=True)
    chosen, used = [], 0
    for r in ranked:
        n = sum(t[4] for t in r[3])
        if used + n <= room:
            chosen.append(r)
            used += n
    return chosen


def write_manifest(out: Path, classes: dict[int, dict[tuple[int, int], str]], sizes) -> None:
    index = {}
    for z, tiles in sorted(classes.items()):
        if z <= BASE_ZOOM:
            xs, ys = tile_range(z)
        else:  # the detail zooms: the box around the tiles that exist
            xs = range(min(x for x, _ in tiles), max(x for x, _ in tiles) + 1)
            ys = range(min(y for _, y in tiles), max(y for _, y in tiles) + 1)
        index[str(z)] = {
            "x": xs.start, "y": ys.start, "w": len(xs), "h": len(ys),
            "rows": ["".join(tiles.get((x, y), ".") for x in xs) for y in ys],
        }  # fmt: skip
    manifest = {
        "version": 3,
        "generated": time.strftime("%Y-%m-%d"),
        "tiles": "{z}/{x}/{y}." + TILE_EXT,
        "format": TILE_EXT,
        "tileSize": TILE_PX,
        "encoding": "hq16",
        "heightStep": HEIGHT_STEP_M,
        "bounds": list(BOUNDS),
        "minzoom": MIN_ZOOM,
        "maxzoom": MAX_ZOOM,
        "baseZoom": BASE_ZOOM,
        "bathymetry": True,
        "seaLevel": {
            "rule": "height < 0 is salt water (the basemap's OpenStreetMap ocean polygons); "
            "everything else, lakes and rivers included, is land",
            "seaMax": SEA_MAX_M,
            "landMin": LAND_MIN_M,
            "coastline": BASEMAP_URL,
        },
        "verticalDatum": "Land: NAVD 88 (US), CGVD2013 (Canada). Sea floor: brought to "
        "approximately NAVD 88, which is about 1.2 m below local mean sea level.",
        "detail": {
            "note": "zoom 12 under every zoom-11 tile with land in it; zoom 13 on the United "
            "States side where it adds the most relief for its size, within the size budget",
        },
        "index": {
            "legend": {
                "L": "tile exists, land only (inland)",
                "S": "tile exists, land and sea (shore)",
                "W": "tile exists, sea only",
                ".": "no tile: use the nearest ancestor that exists",
            },
            "note": "rows[j][i] is tile (x + i, y + j). A tile has all four children or "
            "none (children outside the next zoom's grid are outside the data).",
            "zooms": index,
        },
        "tileCount": {str(z): len(t) for z, t in sorted(classes.items())},
        "bytes": {str(z): sizes[z] for z in sorted(sizes)},
        "attribution": ATTRIBUTION,
    }
    (out / "manifest.json").write_text(json.dumps(manifest, separators=(",", ":")))


def step_tiles(out_dir: str = OUT_DIR) -> None:
    import shutil

    exists = plan_tiles()
    detail12 = [t for t in load_plan()[1] if t in exists[12]]
    out = Path(out_dir)
    tmp = Path(out_dir + ".new")
    if tmp.exists():
        shutil.rmtree(tmp)
    jobs = [(str(tmp), z, x, y) for z in sorted(exists) for x, y in sorted(exists[z])]
    log(f"tiles: cutting {len(jobs)} tiles, zoom {MIN_ZOOM}-12")
    t = time.time()
    classes: dict[int, dict] = {z: {} for z in range(MIN_ZOOM, MAX_ZOOM + 1)}
    sizes = {z: 0 for z in range(MIN_ZOOM, MAX_ZOOM + 1)}
    with ProcessPoolExecutor(os.cpu_count()) as pool:
        for i, (z, x, y, c, n) in enumerate(pool.map(cut_tile, jobs, chunksize=16)):
            classes[z][(x, y)] = c
            sizes[z] += n
            if i % 4000 == 0:
                log(f"  {i}/{len(jobs)} ({time.time() - t:.0f} s)")

        # Zoom 13: write every candidate, keep the ones that earn their bytes
        room = SIZE_BUDGET_MB * 1e6 - MANIFEST_ROOM - sum(sizes.values())
        log(f"tiles: {len(detail12)} zoom-12 tiles may get zoom 13; {room / 1e6:.0f} MB left for them")
        results = []
        for i, r in enumerate(pool.map(zoom13_candidate, [(str(tmp), x, y) for x, y in detail12], chunksize=4)):
            results.append(r)
            if i % 1000 == 0:
                log(f"  zoom 13: {i}/{len(detail12)} ({time.time() - t:.0f} s)")
    chosen = choose_zoom13(results, int(room))
    keep = {(t[1], t[2]) for r in chosen for t in r[3]}
    for r in results:
        for _, x, y, c, n in r[3]:
            if (x, y) in keep:
                classes[13][(x, y)] = c
                sizes[13] += n
            else:
                tile_path(tmp, 13, x, y).unlink()
    for d in (tmp / "13").glob("*"):
        if not any(d.iterdir()):
            d.rmdir()
    if not classes[13]:
        del classes[13], sizes[13]
    write_manifest(tmp, classes, sizes)
    if out.exists():
        shutil.rmtree(out)
    tmp.rename(out)

    total = sum(sizes.values())
    log("zoom   tiles  land shore   sea      MB")
    for z in sorted(sizes):
        n = {c: sum(1 for v in classes[z].values() if v == c) for c in "LSW"}
        log(f"{z:4d} {len(classes[z]):7d} {n['L']:5d} {n['S']:5d} {n['W']:5d} {sizes[z] / 1e6:7.1f}")
    log(f"zoom 13 under {len(chosen)} of {len(detail12)} candidate zoom-12 tiles")
    log(f"total {sum(len(c) for c in classes.values())} tiles, {total / 1e6:.1f} MB "
        f"(budget {SIZE_BUDGET_MB} MB), manifest "
        f"{(out / 'manifest.json').stat().st_size / 1e3:.0f} kB, {time.time() - t:.0f} s")  # fmt: skip
    if total > SIZE_BUDGET_MB * 1e6:
        sys.exit(
            f"tiles: {total / 1e6:.0f} MB is over the {SIZE_BUDGET_MB} MB budget, "
            "before zoom 13: zooms 5-12 alone do not fit."
        )


STEPS = {
    "mask": step_mask,
    "plan": step_plan,
    "bathy": step_bathy,
    "land": step_land,
    "compose": step_compose,
    "tiles": step_tiles,
}


def main() -> None:
    parser = argparse.ArgumentParser(description="Build the terrain tiles.")
    parser.add_argument("steps", nargs="*", help=f"steps to run: {', '.join(STEPS)}")
    parser.add_argument("--force", action="store_true", help="redo the given steps")
    parser.add_argument("--out", default=OUT_DIR)
    args = parser.parse_args()
    BUILD.mkdir(exist_ok=True)
    for name in args.steps or list(STEPS):
        if done(name).exists() and not (args.force and name in args.steps):
            log(f"{name}: already done")
            continue
        log(f"== {name}")
        t = time.time()
        STEPS[name](args.out) if name == "tiles" else STEPS[name]()
        done(name).write_text(time.strftime("%Y-%m-%d %H:%M:%S\n"))
        log(f"== {name} done in {time.time() - t:.0f} s")


if __name__ == "__main__":
    main()
