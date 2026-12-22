#!/usr/bin/env python3
"""
Check the built tiles and render preview images into build/previews/.

  python3 validate.py            # all checks, then previews
  python3 validate.py previews   # only some of: existing edges sign outliers
                                 #   depths previews

Checks (each prints its numbers; the script exits 1 if any fails):
  existing  every published tile up to zoom 12 still has a tile at its
            address; the manifest matches the files; children all or none
  edges     tiles decode to exactly the continuous raster they were cut from,
            and the step across tile edges is no bigger than inside tiles
  sign      sea <= -0.5 m and land >= +0.5 m against the basemap's ocean
            polygons, rasterised here independently of the build
  outliers  height range per zoom; spikes before (published) and after
  depths    depths at known places
"""

from __future__ import annotations

import io
import json
import urllib.error
import urllib.request
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

import build_terrain as bt

TILES = Path(bt.OUT_DIR)
PREVIEWS = bt.BUILD / "previews"
failures: list[str] = []


def decode_png(data: bytes) -> np.ndarray:
    """A Terrarium PNG, as the tile set published them up to version 2."""
    px = np.asarray(Image.open(io.BytesIO(data)).convert("RGB"), dtype=np.float64)
    return px[..., 0] * 256 + px[..., 1] + px[..., 2] / 256 - 32768


def tile(z: int, x: int, y: int) -> np.ndarray | None:
    p = bt.tile_path(TILES, z, x, y)
    return bt.decode_hq16(p.read_bytes()) if p.exists() else None


def manifest() -> dict:
    return json.loads((TILES / "manifest.json").read_text())


def existing_tiles() -> dict[int, set[tuple[int, int]]]:
    out: dict[int, set[tuple[int, int]]] = {}
    for p in TILES.glob(f"*/*/*.{bt.TILE_EXT}"):
        out.setdefault(int(p.parts[-3]), set()).add((int(p.parts[-2]), int(p.stem)))
    return out


def fail(msg: str) -> None:
    failures.append(msg)
    print("  FAIL:", msg)


# ----------------------------------------------------------------------------


def published(path: str) -> bytes | None:
    """A file of the tile set that GitHub Pages serves now (cached in build/),
    or None when it has no such file. It is what this build replaces."""
    cache = bt.BUILD / "published" / path
    if cache.exists():
        return cache.read_bytes()
    try:
        req = urllib.request.Request(f"{bt.PUBLISHED_URL}/{path}", headers={"User-Agent": bt.USER_AGENT})
        with urllib.request.urlopen(req, timeout=60) as r:
            data = r.read()
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        raise
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_bytes(data)
    return data


def published_manifest() -> dict | None:
    data = published("manifest.json")
    return json.loads(data) if data is not None else None


def published_tiles() -> list[tuple[int, int, int]]:
    """Every tile the published manifest lists, as (z, x, y)."""
    m = published_manifest()
    if m is None:
        return []
    out = []
    for z, g in m["index"]["zooms"].items():
        for j, row in enumerate(g["rows"]):
            out += [(int(z), g["x"] + i, g["y"] + j) for i, c in enumerate(row) if c != "."]
    return out


def published_path(z: int, x: int, y: int) -> str:
    m = published_manifest() or {}
    return m.get("tiles", "{z}/{x}/{y}.png").format(z=z, x=x, y=y)


def check_existing() -> None:
    print("== existing: published tile addresses that still have a tile")
    # Zoom 13 is chosen anew by each build within the size budget, so it may
    # move; up to zoom 12 nothing that was covered may become coarser.
    old = published_tiles()
    have = existing_tiles()
    missing = [t for t in old if (t[1], t[2]) not in have.get(t[0], set())]
    low = [t for t in missing if t[0] <= 12]
    print(f"  {len(old)} tiles published, {len(missing)} without a tile now ({len(low)} of them at zoom 12 or below)")
    if low:
        fail(f"{len(low)} tiles up to zoom 12 disappeared, e.g. {low[:5]}")

    # The manifest must describe exactly what is on disk
    m = manifest()["index"]["zooms"]
    have = existing_tiles()
    wrong = 0
    for z, g in m.items():
        listed = {
            (g["x"] + i, g["y"] + j)
            for j, row in enumerate(g["rows"])
            for i, c in enumerate(row)
            if c != "."
        }
        wrong += len(listed ^ have.get(int(z), set()))
    print(f"  manifest index vs files on disk: {wrong} differences")
    if wrong:
        fail("manifest index does not match the files")
    # All four children or none
    partial = 0
    for z, tiles in have.items():
        kids = have.get(z + 1, set())
        if z + 1 <= bt.BASE_ZOOM:
            xs, ys = bt.tile_range(z + 1)
        else:
            xs = ys = None
        for x, y in tiles:
            c = [(2 * x + i, 2 * y + j) for i in (0, 1) for j in (0, 1)]
            if xs is not None:
                c = [t for t in c if t[0] in xs and t[1] in ys]
            n = sum(t in kids for t in c)
            partial += n not in (0, len(c))
    print(f"  tiles with some but not all children: {partial}")
    if partial:
        fail("children are not all-or-none")


def check_edges() -> None:
    print("== edges")
    have = existing_tiles()
    for z in sorted(have):
        cross, inside, raster_diff = [], [], 0.0
        for x, y in sorted(have[z]):
            a = tile(z, x, y)
            src = bt.tile_heights(z, x, y)
            raster_diff = max(raster_diff, float(np.abs(a - np.round(src * 4) / 4).max()))
            if (x + 1, y) in have[z]:
                b = tile(z, x + 1, y)
                cross.append(np.abs(a[:, -1] - b[:, 0]))
                inside.append(np.abs(a[:, -2] - a[:, -1]))
            if (x, y + 1) in have[z]:
                b = tile(z, x, y + 1)
                cross.append(np.abs(a[-1, :] - b[0, :]))
                inside.append(np.abs(a[-2, :] - a[-1, :]))
        c, i = np.concatenate(cross), np.concatenate(inside)
        print(
            f"  zoom {z:2d}: tile vs continuous raster max diff {raster_diff:.3f} m; "
            f"step across edges mean {c.mean():.2f} p99 {np.percentile(c, 99):.1f} max {c.max():.0f} m, "
            f"inside tiles mean {i.mean():.2f} p99 {np.percentile(i, 99):.1f} max {i.max():.0f} m"
        )
        if raster_diff > 0:
            fail(f"zoom {z}: tiles differ from their raster by {raster_diff}")
        if c.mean() > 1.1 * i.mean() + 0.05:
            fail(f"zoom {z}: steps across tile edges are larger than inside tiles")


def ocean_pil(z: int, x: int, y: int, size: int = 256) -> np.ndarray | None:
    """The basemap's ocean in one tile, rasterised with Pillow (the build
    uses GDAL), at 4x and reduced, as a sea fraction per pixel."""
    data = bt.basemap_tile(z, x, y)
    if data is None:
        return None
    rings, extent = bt.ocean_rings(data)
    k = 4
    img = Image.new("1", (size * k, size * k), 0)
    draw = ImageDraw.Draw(img)
    s = size * k / extent

    def area(r):
        return sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(r, r[1:]))

    for r in rings:  # outer rings fill, holes (opposite winding) clear
        draw.polygon([(px * s, py * s) for px, py in r], fill=1 if area(r) > 0 else 0)
    a = np.asarray(img, dtype=np.float32)
    return a.reshape(size, k, size, k).mean(axis=(1, 3))


def check_sign() -> None:
    print("== sign: against the basemap's ocean polygons")
    have = existing_tiles()
    m = manifest()["index"]["zooms"]
    rng = np.random.default_rng(1)
    # Zoom 13 tiles compare one to one with zoom-13 vector tiles. Willapa Bay
    # and Grays Harbor (tidal flats) are always in the sample.
    shore13 = sorted(
        (g["x"] + i, g["y"] + j)
        for g in [m["13"]]
        for j, row in enumerate(g["rows"])
        for i, c in enumerate(row)
        if c == "S"
    )
    flats = [
        t for t in shore13
        if (lambda b: -124.2 < b[0] < -123.7 and 46.35 < b[1] < 47.05)(bt.tile_lnglat_bounds(13, *t))
    ]  # fmt: skip
    sample = {tuple(t) for t in rng.choice(shore13, 300, replace=False)} | set(flats)
    n = bad_sea = bad_land = edge = 0
    worst = 0.0
    for x, y in sorted(sample):
        frac = ocean_pil(13, x, y)
        if frac is None:
            continue
        h = tile(13, x, y)
        sea, land = frac == 1, frac == 0  # pixels wholly one or the other
        n += h.size
        edge += int((~sea & ~land).sum())
        bad_sea += int((h[sea] > bt.SEA_MAX_M).sum())
        bad_land += int((h[land] < bt.LAND_MIN_M).sum())
        if sea.any():
            worst = max(worst, float(h[sea].max()))
    print(
        f"  zoom 13: {len(sample)} shore tiles ({len(flats)} on Willapa Bay / Grays Harbor), "
        f"{n} pixels, {edge} on the coastline itself (not judged)"
    )
    print(f"  sea pixels above {bt.SEA_MAX_M} m: {bad_sea}; land pixels below {bt.LAND_MIN_M} m: {bad_land}")
    print(f"  highest sea pixel: {worst} m")
    if bad_sea or bad_land:
        # The two rasterisers can disagree on pixels the coastline touches
        if (bad_sea + bad_land) / max(n, 1) > 1e-4:
            fail(f"sign rule broken on {bad_sea + bad_land} of {n} pixels")

    # Every tile, every zoom: nothing in the forbidden band between the two
    for z in sorted(have):
        band = 0
        for x, y in have[z]:
            h = tile(z, x, y)
            band += int(((h > bt.SEA_MAX_M) & (h < bt.LAND_MIN_M)).sum())
        print(f"  zoom {z:2d}: pixels between {bt.SEA_MAX_M} and {bt.LAND_MIN_M} m: {band}")
        if band:
            fail(f"zoom {z}: {band} pixels are neither clearly land nor sea")

    # Lower zooms: a pixel is sea when at least half of it is
    for z in (11, 12):
        g = m[str(z)]
        shore = [
            (g["x"] + i, g["y"] + j)
            for j, row in enumerate(g["rows"])
            for i, c in enumerate(row)
            if c == "S"
        ]
        pick = [tuple(t) for t in rng.choice(shore, 60, replace=False)]
        n = bad = 0
        k = 2 ** (13 - z)
        for x, y in pick:
            parts = [[ocean_pil(13, x * k + i, y * k + j, 256) for i in range(k)] for j in range(k)]
            if any(p is None for row in parts for p in row):
                continue
            frac = np.block(parts)
            frac = frac.reshape(256, k, 256, k).mean(axis=(1, 3))
            h = tile(z, x, y)
            # Beyond the bounds the basemap has nothing and the build goes by
            # the elevation data instead: not judged here
            f = 2 ** (z - bt.BASE_ZOOM) * 256
            inside = ~bt.outside_bounds(z, (x - bt.COV_XS.start * f // 256) * 256, (y - bt.COV_YS.start * f // 256) * 256, 256, 256)
            clear_sea, clear_land = (frac > 0.75) & inside, (frac < 0.25) & inside
            n += int(clear_sea.sum() + clear_land.sum())
            bad += int((h[clear_sea] > bt.SEA_MAX_M).sum() + (h[clear_land] < bt.LAND_MIN_M).sum())
        print(f"  zoom {z}: {len(pick)} shore tiles, {n} clearly land or sea pixels, {bad} with the wrong sign")
        if bad / max(n, 1) > 1e-4:
            fail(f"zoom {z}: sign rule broken on {bad} pixels")


def old_tile(z: int, x: int, y: int) -> np.ndarray | None:
    data = published(published_path(z, x, y))
    if data is None:
        return None
    return bt.decode_hq16(data) if data[:1] == b"x" else decode_png(data)


def spikes(h: np.ndarray) -> tuple[int, float]:
    """The website's own test: land pixels more than 30 m from the median of
    their 3x3 neighbourhood. Count, and the largest difference."""
    d = np.abs(h - ndimage.median_filter(h, 3))
    d[h < 3] = 0  # the old tiles' water
    return int((d > 30).sum()), float(d.max())


def check_outliers() -> None:
    print("== outliers")
    have = existing_tiles()
    for z in sorted(have):
        lo, hi = 1e9, -1e9
        for x, y in have[z]:
            h = tile(z, x, y)
            lo, hi = min(lo, h.min()), max(hi, h.max())
        print(f"  zoom {z:2d}: min {lo:.1f} m, max {hi:.1f} m")
        if lo < -4500 or hi > 4500:
            fail(f"zoom {z}: height out of range")

    # Spikes, before and after cleaning, by the build's own definition
    # (bt.despike), on the rasters: the land as downloaded against the result
    from osgeo import gdal

    def count(read, z, windows):
        p = bt.CLEAN[z]
        n, worst = 0, 0.0
        for win in windows:
            h = read(*win)
            ok = h > 0.5
            cleaned, k = bt.despike(np.where(ok, h, 0).astype(np.float32), ok, p["window"], p["spike_m"])
            n += k
            if k:
                worst = max(worst, float(np.abs(cleaned - np.where(ok, h, 0)).max()))
        return n, worst

    W, H = bt.grid_size(11)
    wins = [(x, y, min(2048, W - x), min(2048, H - y)) for y in range(0, H, 2048) for x in range(0, W, 2048)]
    before = count(lambda *w: bt.read_raster(bt.BUILD / "mosaic.tif", *w, bt.NODATA), 11, wins)
    after = count(lambda *w: bt.read_raster(bt.BUILD / "h11.tif", *w, bt.NODATA), 11, wins)
    print(f"  zoom 11, whole area: spike pixels before {before[0]} (largest {before[1]:.0f} m), after {after[0]} (largest {after[1]:.0f} m)")
    # Zoom 13 is built under every zoom-11 tile with land: a fixed sample of
    # them (a 7 x 7 median on all of it would take hours)
    detail11, _ = bt.load_plan()
    rng = np.random.default_rng(13)
    detail11 = [detail11[i] for i in sorted(rng.choice(len(detail11), min(250, len(detail11)), replace=False))]
    wins = [((x - bt.COV_XS.start) * 1024, (y - bt.COV_YS.start) * 1024, 1024, 1024) for x, y in detail11]
    before = count(bt.read_land13, 13, wins)
    after = count(lambda *w: bt.read_raster(bt.BUILD / "h13.tif", *w, bt.NODATA), 13, wins)
    print(f"  zoom 13, {len(wins)} sampled zoom-11 tiles: spike pixels before {before[0]} (largest {before[1]:.0f} m), after {after[0]} (largest {after[1]:.0f} m)")
    # Land below sea level in the downloaded data (pits)
    low = n = 0
    lowest = 0.0
    for win in wins:
        h = bt.read_land13(*win)
        sea = bt.read_raster(bt.BUILD / "mask13.tif", *win, 0) == 1
        pit = (h < -5) & (h > bt.NODATA + 1) & ~sea
        low += int(pit.sum())
        if pit.any():
            lowest = min(lowest, float(h[pit].min()))
    print(f"  zoom 13 land below -5 m as downloaded: {low} px (lowest {lowest:.0f} m); in the tiles: 0 (sign rule)")
    # The website's own test on Kitsap, where it reported a -1394 m pixel
    xs, ys = range(325, 330), range(712, 720)
    b = a = 0
    lowest_old = 0.0
    for x in xs:
        for y in ys:
            o, n11 = old_tile(11, x, y), tile(11, x, y)
            if o is None or n11 is None:
                continue
            lowest_old = min(lowest_old, float(o.min()))
            b += spikes(o)[0]
            a += spikes(np.where(n11 < 3, 0, n11))[0]
    print(f"  Kitsap / Seattle, zoom 11, land pixels > 30 m from their 3x3 median: published {b}, now {a}; lowest height published {lowest_old:.0f} m")


def sample_box(west, south, east, north, z=11) -> np.ndarray:
    """Heights of the zoom's raster inside a lon/lat box."""
    import math

    x0, y1 = bt.lnglat_to_merc(west, south)
    x1, y0 = bt.lnglat_to_merc(east, north)
    ox, oy = bt.grid_origin()
    r = bt.grid_res(z)
    c0, c1 = math.floor((x0 - ox) / r), math.ceil((x1 - ox) / r)
    r0, r1 = math.floor((oy - y0) / r), math.ceil((oy - y1) / r)
    from osgeo import gdal

    ds = gdal.Open(str(bt.BUILD / f"h{z}.tif"))
    return ds.GetRasterBand(1).ReadAsArray(c0, r0, c1 - c0, r1 - r0)


def check_depths() -> None:
    print("== depths at known places (metres below the tiles' zero, zoom 11)")
    places = [
        # name, box, expected range of the deepest part
        ("Puget Sound main basin off Seattle", (-122.50, 47.58, -122.40, 47.70), (150, 290)),
        ("Hood Canal (Dabob Bay to Hoodsport)", (-123.15, 47.40, -122.75, 47.80), (100, 200)),
        ("Strait of Juan de Fuca, mid-strait", (-124.3, 48.20, -123.7, 48.40), (100, 280)),
        ("Admiralty Inlet sill (deepest point of the shallowest crossing)", None, (55, 80)),
        ("Shelf off Grays Harbor at 124.6 W", (-124.62, 46.95, -124.58, 47.05), (60, 130)),
        ("Shelf break off Washington at 124.95 W", (-124.97, 46.95, -124.93, 47.05), (130, 600)),
        ("Continental slope at 125.4 W", (-125.42, 46.95, -125.38, 47.05), (1000, 2600)),
        ("Abyssal plain at 127.5 W", (-127.6, 46.9, -127.4, 47.1), (2400, 3000)),
        ("Strait of Georgia off Nanaimo", (-123.75, 49.15, -123.45, 49.35), (300, 450)),
        ("Willapa Bay (tidal flats and channels)", (-124.05, 46.40, -123.90, 46.70), (5, 40)),
        ("Shelf off Newport, Oregon at 124.4 W", (-124.42, 44.55, -124.38, 44.65), (60, 130)),
        ("Continental slope off Newport at 125.2 W", (-125.22, 44.55, -125.18, 44.65), (1000, 2600)),
        # Inside the jetties the basemap has no ocean (Yaquina Bay is land by
        # the sea-level rule), so only the dredged entrance can be checked
        ("Yaquina Bay entrance, between and off the jetties", (-124.095, 44.605, -124.070, 44.620), (5, 25)),
    ]
    for name, box, (lo, hi) in places:
        if box is None:
            # Sill: along the inlet between Port Townsend and Whidbey Island,
            # the smallest of the cross-channel maximum depths
            h = sample_box(-122.80, 48.08, -122.60, 48.20)
            sea = np.where(h < 0, -h, 0)
            # the channel runs NW-SE; take cross-sections along rows
            deepest = sea.max(axis=1)
            d = float(deepest[deepest > 0].min())
            desc = f"{d:.0f} m"
        else:
            h = sample_box(*box)
            sea = -h[h < 0]
            d = float(sea.max()) if sea.size else 0.0
            desc = f"deepest {d:.0f} m, median {np.median(sea):.0f} m, {sea.size / h.size:.0%} sea"
        ok = lo <= d <= hi
        print(f"  {'ok  ' if ok else 'OFF '} {name}: {desc} (expected {lo}-{hi})")
        if not ok:
            fail(f"depth at {name}: {d:.0f} m, expected {lo}-{hi}")


# ----------------------------------------------------------------------------
# Previews
# ----------------------------------------------------------------------------


def mosaic(z: int, west, south, east, north) -> np.ndarray:
    """Decoded tiles (not the build rasters) covering a lon/lat box; NaN
    where a tile does not exist."""
    import math

    s = bt.tile_size_m(z)
    x0, y1 = bt.lnglat_to_merc(west, south)
    x1, y0 = bt.lnglat_to_merc(east, north)
    tx0, tx1 = math.floor((x0 + bt.ORIGIN) / s), math.floor((x1 + bt.ORIGIN) / s)
    ty0, ty1 = math.floor((bt.ORIGIN - y0) / s), math.floor((bt.ORIGIN - y1) / s)
    out = np.full(((ty1 - ty0 + 1) * 256, (tx1 - tx0 + 1) * 256), np.nan)
    for ty in range(ty0, ty1 + 1):
        for tx in range(tx0, tx1 + 1):
            h = tile(z, tx, ty)
            if h is not None:
                out[(ty - ty0) * 256 :, (tx - tx0) * 256 :][:256, :256] = h
    return out


def render(h: np.ndarray, metres_per_px: float, depth_scale: float = 300.0) -> Image.Image:
    """Hillshaded land (green to grey) and sea floor (light to dark blue by
    depth, with its own relief shaded so seams and steps show)."""
    nan = np.isnan(h)
    hf = np.where(nan, 0, h)
    sea = hf < 0
    gy, gx = np.gradient(hf, metres_per_px)
    # Exaggerate: 2x on land as the site does, more under water where slopes are gentle
    k = np.where(sea, 6.0, 2.0)
    nx, ny, nz = -gx * k, gy * k, 1.0
    norm = np.sqrt(nx**2 + ny**2 + nz**2)
    light = np.array([-0.5, 0.5, 0.7])
    light = light / np.linalg.norm(light)
    shade = np.clip((nx * light[0] + ny * light[1] + nz * light[2]) / norm, 0, 1)
    shade = 0.35 + 0.65 * shade / light[2]
    t = np.clip(hf / 1500, 0, 1)[..., None]
    land = np.array([150, 175, 120]) * (1 - t) + np.array([235, 235, 235]) * t
    d = (1 - np.exp(np.minimum(hf, 0) / depth_scale))[..., None]
    water = np.array([170, 215, 235]) * (1 - d) + np.array([15, 45, 95]) * d
    rgb = np.where(sea[..., None], water, land) * np.clip(shade, 0, 1.25)[..., None]
    rgb[nan] = (255, 0, 255)  # no tile
    return Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8))


def previews() -> None:
    print("== previews")
    PREVIEWS.mkdir(parents=True, exist_ok=True)
    views = [
        # name, zoom, box, depth scale for the colour ramp
        ("overview_z8", 8, (-129.0, 43.6, -118.6, 51.9), 1500),
        ("oregon_coast_z9", 9, (-126.0, 43.5, -123.0, 45.6), 600),
        ("yaquina_alsea_z12", 12, (-124.15, 44.38, -123.9, 44.68), 30),
        ("siletz_z12", 12, (-124.08, 44.85, -123.95, 44.96), 20),
        ("seam_old_south_edge_z11", 11, (-125.2, 44.8, -123.6, 45.4), 600),
        ("salish_sea_z9", 9, (-125.5, 46.9, -122.0, 50.3), 250),
        ("puget_sound_z11", 11, (-123.2, 47.0, -122.15, 48.25), 200),
        ("san_juans_z12", 12, (-123.3, 48.38, -122.6, 48.82), 200),
        ("seattle_z13", 13, (-122.56, 47.52, -122.30, 47.70), 200),
        ("hood_canal_z13", 13, (-123.20, 47.33, -122.85, 47.50), 150),
        ("willapa_z12", 12, (-124.15, 46.33, -123.70, 46.78), 30),
        ("willapa_z13", 13, (-124.10, 46.60, -123.88, 46.76), 20),
        ("grays_harbor_z12", 12, (-124.25, 46.82, -123.75, 47.08), 30),
        ("columbia_mouth_z12", 12, (-124.2, 46.12, -123.65, 46.35), 40),
        # Joins between sea-floor sources
        ("seam_shelf_z11", 11, (-126.0, 46.4, -124.0, 48.6), 600),
        ("seam_georgia_z11", 11, (-124.3, 48.6, -122.7, 49.6), 300),
        ("seam_juan_de_fuca_entrance_z11", 11, (-125.6, 48.1, -124.2, 48.9), 300),
        ("victoria_z12", 12, (-123.65, 48.28, -123.2, 48.55), 150),
    ]
    for name, z, box, scale in views:
        h = mosaic(z, *box)
        lat = (box[1] + box[3]) / 2
        img = render(h, bt.ground_m_per_px(z, lat), scale)
        if max(img.size) > 2000:
            f = 2000 / max(img.size)
            img = img.resize((round(img.width * f), round(img.height * f)), Image.LANCZOS)
        img.save(PREVIEWS / f"{name}.png")
        print(f"  {PREVIEWS / name}.png  {img.size}")


CHECKS = {
    "existing": check_existing,
    "edges": check_edges,
    "sign": check_sign,
    "outliers": check_outliers,
    "depths": check_depths,
    "previews": previews,
}

if __name__ == "__main__":
    for name in sys.argv[1:] or list(CHECKS):
        CHECKS[name]()
    if failures:
        print(f"\n{len(failures)} check(s) failed:")
        for f in failures:
            print("  -", f)
        sys.exit(1)
    print("\nall checks passed")
