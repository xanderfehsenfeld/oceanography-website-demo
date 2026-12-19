"""Daily surface fields, 2013-2024 (the surface explorer).

Two steps:

  index   Reads only HDF5 metadata. For every variable and day, records where
          that day's compressed chunk sits in the source file. The site uses
          this to fetch a single day straight from the bucket with an HTTP
          range request (each chunk is one whole day: ~1.1 MB compressed), so
          full-resolution daily maps need no hosting of their own.

  series  Downloads every day of every variable once (about 24 GB, streamed,
          never stored) and keeps a small summary of each:
            * block means: the average over each BLOCK x BLOCK group of cells,
              written as tiles of daily time series, so clicking a point on
              the map loads one small file instead of 4,383 days of maps;
            * preset-region means, one series per region.
          Resumable: progress is cached in backend/.cache/oceanpipe.

Usage:
  uv run --group pipeline python -m oceanpipe.surface index
  uv run --group pipeline python -m oceanpipe.surface series [--vars temp,salt] [--days N]
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import re
import threading
import time
import zlib
from concurrent.futures import ThreadPoolExecutor

import numpy as np
import requests

from .common import (
    BASE_URL,
    CACHE_DIR,
    FILL_THRESHOLD,
    NO_DATA,
    OUT_DIR,
    SURFACE_FILES,
    Encoding,
    Grid,
    human,
    load_grid,
    open_remote,
    write_gz,
    write_json,
)
from .regions import region_masks, regions_json

OUT = OUT_DIR / "surface"

VARIABLES = {
    "temp": Encoding(min=-1.0, max=25.0),
    "salt": Encoding(min=0.0, max=34.0),
    "oxygen": Encoding(min=0.0, max=500.0),
    "phytoplankton": Encoding(min=0.0, max=35.0, scale="log1p"),
    "NO3": Encoding(min=0.0, max=47.0),
}

# 8 x 8 cells is ~4 km in Puget Sound. 4 x 4 would be ~165 MB for all five
# variables; 8 x 8 is ~47 MB.
BLOCK = 8  # cells per block side for the click-to-investigate series
TILE = 8  # blocks per tile side: one click fetches ~250 KB


# --------------------------------------------------------------------------- index


def _start_date(units: str) -> dt.date:
    m = re.search(r"since (\d{4})-(\d{2})-(\d{2})", units)
    assert m, units
    return dt.date(*map(int, m.groups()))


def build_index() -> None:
    files = []
    offsets = {v: [] for v in VARIABLES}
    first = None
    expected = None
    for path in SURFACE_FILES:
        f = open_remote(path)
        units = f["ocean_time"].attrs["units"]
        units = units.decode() if isinstance(units, bytes) else units
        t = f["ocean_time"][:]
        assert np.all(np.diff(t) == 1), f"{path}: days are not consecutive"
        start = _start_date(units) + dt.timedelta(days=int(t[0]))
        first = first or start
        if expected:
            assert start == expected, f"{path} starts {start}, expected {expected}"
        expected = start + dt.timedelta(days=len(t))
        files.append({"path": path, "start": start.isoformat(), "days": len(t)})
        for v in VARIABLES:
            ds = f[v]
            # The browser's decoder handles exactly this layout; fail loudly if
            # a re-extraction ever changes it.
            assert ds.chunks == (1, *ds.shape[1:]), (v, ds.chunks)
            assert ds.dtype == np.dtype("<f4"), (v, ds.dtype)
            assert ds.compression == "gzip" and ds.shuffle and not ds.fletcher32, v
            native_shape = ds.shape[1:]
            for i in range(len(t)):
                info = ds.id.get_chunk_info_by_coord((i, 0, 0))
                offsets[v].append((info.byte_offset, info.size))
            print(f"  {path.rsplit('/', 1)[-1]} {v}: {len(t)} chunks")

    for v, pairs in offsets.items():
        write_gz(OUT / "index" / f"{v}.bin.gz", np.asarray(pairs, dtype="<f8").tobytes())

    grid = load_grid()
    manifest = {
        "title": "Daily surface fields (tidally averaged)",
        "model": "cas7_t0_x4b",
        "sourceBase": BASE_URL,
        "start": first.isoformat(),
        "dayCount": sum(f["days"] for f in files),
        "files": files,
        "nativeShape": list(native_shape),
        "chunk": {"dtype": "float32", "filters": ["shuffle", "deflate"], "fill": ">1e10"},
        "index": {v: f"index/{v}.bin.gz" for v in VARIABLES},
        "variables": {v: {"encoding": e.to_json()} for v, e in VARIABLES.items()},
    }
    old = _read_manifest()
    for key in ("series", "regionSeries"):
        if key in old:
            manifest[key] = old[key]
    write_json(OUT / "manifest.json", manifest)
    assert tuple(native_shape) == grid.native_shape
    _check_decoder(manifest)


def _read_manifest() -> dict:
    p = OUT / "manifest.json"
    return json.loads(p.read_text()) if p.exists() else {}


# ------------------------------------------------------------------- chunk access


def decode_chunk(raw: bytes, native_shape) -> np.ndarray:
    """Reference implementation of the browser decoder (lib/ocean/chunk.ts):
    zlib inflate, undo the 4-byte shuffle filter, read little-endian float32."""
    data = np.frombuffer(zlib.decompress(raw), dtype=np.uint8)
    n = data.size // 4
    return data.reshape(4, n).T.copy().view("<f4").reshape(native_shape)


def _load_index(var: str) -> np.ndarray:
    import gzip

    return np.frombuffer(gzip.decompress((OUT / "index" / f"{var}.bin.gz").read_bytes()), "<f8").reshape(-1, 2)


def _file_for_day(manifest: dict, day: int) -> str:
    for f in manifest["files"]:
        if day < f["days"]:
            return f["path"]
        day -= f["days"]
    raise IndexError(day)


_local = threading.local()


def fetch_day(manifest: dict, index: np.ndarray, day: int) -> np.ndarray:
    session = getattr(_local, "session", None) or requests.Session()
    _local.session = session
    offset, size = int(index[day, 0]), int(index[day, 1])
    url = BASE_URL + _file_for_day(manifest, day)
    for attempt in range(5):
        try:
            r = session.get(url, headers={"Range": f"bytes={offset}-{offset + size - 1}"}, timeout=60)
            r.raise_for_status()
            assert len(r.content) == size, (len(r.content), size)
            return decode_chunk(r.content, manifest["nativeShape"])
        except Exception as e:  # noqa: BLE001 - network hiccups: retry
            if attempt == 4:
                raise
            print(f"    retry day {day}: {e}")
            time.sleep(2**attempt)
    raise AssertionError


def _check_decoder(manifest: dict) -> None:
    """Decode a few chunks by hand and compare with h5py's reading."""
    for var in ("temp", "phytoplankton"):
        index = _load_index(var)
        for day in (0, manifest["dayCount"] - 1):
            mine = fetch_day(manifest, index, day)
            path = _file_for_day(manifest, day)
            local = day if path == manifest["files"][0]["path"] else day - manifest["files"][0]["days"]
            ref = open_remote(path)[var][local]
            assert np.array_equal(mine, ref), (var, day)
    print("decoder check: byte-identical to h5py")


# --------------------------------------------------------------------- series


def block_means(field: np.ndarray, block: int) -> np.ndarray:
    rows, cols = field.shape
    br, bc = -(-rows // block), -(-cols // block)
    padded = np.full((br * block, bc * block), np.nan, np.float32)
    padded[:rows, :cols] = field
    blocks = padded.reshape(br, block, bc, block)
    count = np.sum(~np.isnan(blocks), axis=(1, 3))
    total = np.nansum(blocks, axis=(1, 3))
    # (warnings.catch_warnings isn't thread-safe, so avoid nanmean's
    # all-land-block warning instead of silencing it)
    return np.where(count > 0, total / np.maximum(count, 1), np.nan).astype(np.float32)


def delta_encode(series: np.ndarray) -> np.ndarray:
    """Byte-wise day-to-day differences along the last axis (mod 256): the
    first byte is kept, each later byte is the change from the day before.
    Lossless, and compresses ~20% better than raw values."""
    out = series.copy()
    out[..., 1:] = series[..., 1:] - series[..., :-1]  # uint8 arithmetic wraps
    return out


def delta_decode(deltas: np.ndarray) -> np.ndarray:
    return np.cumsum(deltas, axis=-1, dtype=np.uint64).astype(np.uint8)


def build_series(vars_: list[str], limit_days: int | None, workers: int, allow_partial: bool = False) -> None:
    manifest = _read_manifest()
    assert manifest, "run `index` first"
    grid = load_grid()
    masks = region_masks(grid)
    region_ids = list(masks)
    days = manifest["dayCount"] if limit_days is None else limit_days
    br, bc = -(-grid.shape[0] // BLOCK), -(-grid.shape[1] // BLOCK)
    CACHE_DIR.mkdir(parents=True, exist_ok=True)

    for var in vars_:
        enc = VARIABLES[var]
        index = _load_index(var)
        blocks_path = CACHE_DIR / f"surface_{var}_b{BLOCK}.u8"
        regions_path = CACHE_DIR / f"surface_{var}_regions.f4"
        done_path = CACHE_DIR / f"surface_{var}_done.npy"
        total_days = manifest["dayCount"]
        fresh = not blocks_path.exists()
        blocks = np.memmap(blocks_path, np.uint8, "w+" if fresh else "r+", shape=(total_days, br * bc))
        if fresh:
            blocks[:] = NO_DATA
        regions = np.memmap(regions_path, np.float32, "w+" if fresh else "r+", shape=(total_days, len(region_ids)))
        if fresh:
            regions[:] = np.nan
        done = np.load(done_path) if done_path.exists() else np.zeros(total_days, bool)
        todo = [d for d in range(days) if not done[d]]
        print(f"{var}: {len(todo)} days to fetch ({int(done[:days].sum())} cached)")

        t0 = time.time()

        def work(day: int) -> int:
            native = fetch_day(manifest, index, day)
            field = grid.crop(native)
            blocks[day] = enc.encode(block_means(field, BLOCK)).reshape(-1)
            regions[day] = [np.nanmean(field[masks[k]]) for k in region_ids]
            return day

        with ThreadPoolExecutor(workers) as pool:
            for i, day in enumerate(pool.map(work, todo)):
                done[day] = True
                if (i + 1) % 100 == 0 or i + 1 == len(todo):
                    blocks.flush()
                    regions.flush()
                    np.save(done_path, done)
                    rate = (i + 1) / (time.time() - t0)
                    print(f"  {var} {i + 1}/{len(todo)} days ({rate:.1f}/s, ~{(len(todo) - i - 1) / rate / 60:.0f} min left)")

        if not done.all() and not allow_partial:
            print(f"{var}: {int((~done).sum())} days still missing; skipping output (re-run to finish)")
            continue
        _write_series(var, enc, np.asarray(blocks), np.asarray(regions), region_ids, br, bc, manifest)

    write_json(OUT / "manifest.json", manifest)


def _write_series(var, enc, blocks, regions, region_ids, br, bc, manifest) -> None:
    total = 0
    tiles = 0
    land = (blocks == NO_DATA).all(axis=0).reshape(br, bc)
    grid_blocks = blocks.reshape(blocks.shape[0], br, bc)
    for ty in range(-(-br // TILE)):
        for tx in range(-(-bc // TILE)):
            rs, cs = slice(ty * TILE, (ty + 1) * TILE), slice(tx * TILE, (tx + 1) * TILE)
            if land[rs, cs].all():
                continue
            tile = np.full((TILE, TILE, blocks.shape[0]), NO_DATA, np.uint8)
            part = grid_blocks[:, rs, cs].transpose(1, 2, 0)
            tile[: part.shape[0], : part.shape[1]] = part
            # Block-major: each block's whole time series is contiguous.
            total += write_gz(OUT / "series" / var / f"{ty}-{tx}.bin.gz", delta_encode(tile).tobytes())
            tiles += 1
    total += write_gz(OUT / "regions" / f"{var}.bin.gz", enc.encode(regions).tobytes())
    manifest["series"] = {"blockSize": BLOCK, "tileSize": TILE, "blockRows": br, "blockCols": bc, "path": "series/{var}/{ty}-{tx}.bin.gz", "delta": True}
    manifest["regionSeries"] = {"regions": region_ids, "path": "regions/{var}.bin.gz", "layout": "day-major"}
    manifest["variables"][var]["series"] = True
    print(f"{var}: wrote {tiles} tiles + region series, {human(total)}")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("index")
    s = sub.add_parser("series")
    s.add_argument("--vars", default=",".join(VARIABLES))
    s.add_argument("--days", type=int, default=None, help="only the first N days (for testing)")
    s.add_argument("--workers", type=int, default=12)
    s.add_argument("--allow-partial", action="store_true", help="write outputs even if days are missing (testing)")
    args = parser.parse_args()
    if args.cmd == "index":
        build_index()
    else:
        build_series(args.vars.split(","), args.days, args.workers, args.allow_partial)


if __name__ == "__main__":
    main()
