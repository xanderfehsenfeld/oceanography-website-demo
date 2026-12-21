"""Water-column sections, 2014-2024 (the cross-sections page).

Temperature, salinity, oxygen and along-section velocity in all 30 model
layers at stations about 1 km apart along the lines in sections.json, for
each monthly mean and for the 12 climatological months (the mean of the 11
Januaries, and so on).

Writes to <OUT_DIR>/sections/:
  manifest.json            months, encodings, and for each section its
                           stations (distance, position, seabed depth),
                           place names and colour ranges
  <section>/depths.bin.gz  depth of each layer's centre at each station
  <section>/<var>.bin.gz   132 monthly frames then 12 climatological ones

The model's layers follow the sea floor (ROMS "s-coordinates"), so every
station has its own 30 depths; they are computed from the grid (see
`layer_depths`) and checked against the z_rho the files carry.

Cost: a 3-D variable is stored in 8 compressed chunks (2 in the vertical x
2 x 2 in the horizontal) and a chunk can only be read whole. The three lines
between them touch all four horizontal quarters of the grid, so every chunk
of the five variables is needed: 175 MB of each ~800 MB file, 23 GB in
all, by HTTP range request. Resumable: each month's stations are cached in
backend/.cache/oceanpipe/sections as they arrive.

Usage: uv run --group pipeline python -m oceanpipe.sections [--months N]
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import os
import time
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from .common import CACHE_DIR, FILL_THRESHOLD, OUT_DIR, human, open_remote, write_gz, write_json
from .hypoxia import YEARS, mg_per_litre_factor, month_path, oxygen_units

OUT = OUT_DIR / "sections"
DEFINITIONS = Path(__file__).with_name("sections.json")

STEP_M = 1000.0  # distance between samples along a line
# The line's direction at a station is taken over this distance either side,
# so a kink between two waypoints doesn't swing the velocity's reference.
TANGENT_HALF_SPAN_M = 1500.0
LAYERS = 30
NO_DATA_16 = 65535

M_PER_DEG_LAT = 110_540.0
M_PER_DEG_LON = 111_320.0  # at the equator


@dataclass(frozen=True)
class Encoding16:
    """Maps floats linearly onto 0..65534 (65535 = no data). Two bytes rather
    than the one used for maps: the page subtracts a climatological month
    from a month, and with one byte the difference would show as bands."""

    min: float
    max: float

    def encode(self, values: np.ndarray) -> np.ndarray:
        with np.errstate(invalid="ignore"):
            t = (np.clip(values, self.min, self.max) - self.min) / (self.max - self.min)
        q = np.rint(t * (NO_DATA_16 - 1))
        return np.where(np.isfinite(q), q, NO_DATA_16).astype("<u2")

    def decode(self, q: np.ndarray) -> np.ndarray:
        v = self.min + q.astype(np.float64) / (NO_DATA_16 - 1) * (self.max - self.min)
        return np.where(q == NO_DATA_16, np.nan, v)

    def to_json(self) -> dict:
        return {"min": self.min, "max": self.max, "scale": "linear", "bytes": 2}


# id -> (label, units, encoding). The ranges are wide enough for anything
# the model holds; steps are 0.0005 degC, 0.0006 psu, 0.0003 mg/L, 0.005 cm/s.
VARIABLES = {
    "temp": ("Temperature", "°C", Encoding16(-2.0, 30.0)),
    "salt": ("Salinity", "psu", Encoding16(0.0, 36.0)),
    "oxygen": ("Dissolved oxygen", "mg/L", Encoding16(0.0, 20.0)),
    # 32767 is exactly 0, so the sign of the flow survives quantizing
    "along": ("Velocity along the line", "m/s", Encoding16(-1.5, 1.5)),
}


def shuffle16(q: np.ndarray) -> bytes:
    """All the low bytes, then all the high bytes (HDF5's shuffle filter;
    lib/ocean/bytes.ts `unshuffle` undoes it). The high bytes barely change
    from value to value, so gzip does far better on them alone."""
    b = np.ascontiguousarray(q, dtype="<u2").view(np.uint8).reshape(-1, 2)
    return b.T.tobytes()


def unshuffle16(data: bytes) -> np.ndarray:
    b = np.frombuffer(data, np.uint8).reshape(2, -1)
    return np.ascontiguousarray(b.T).view("<u2").ravel()


# ---------------------------------------------------------------- geometry


def sample_line(waypoints, step_m: float = STEP_M):
    """Points every `step_m` along a line of [lon, lat] waypoints.

    Returns (distance [m], lon, lat, east, north): the last two are the unit
    direction of travel at each point. Distances are on a local flat map
    (one cos(latitude) for the whole line), accurate to ~0.1% over lines a
    degree or two long."""
    wp = np.asarray(waypoints, dtype=np.float64)
    kx = M_PER_DEG_LON * np.cos(np.radians(wp[:, 1].mean()))
    x, y = wp[:, 0] * kx, wp[:, 1] * M_PER_DEG_LAT
    along = np.concatenate([[0.0], np.cumsum(np.hypot(np.diff(x), np.diff(y)))])
    d = np.arange(0.0, along[-1] + 1e-6, step_m)

    def at(dist):
        dist = np.clip(dist, 0.0, along[-1])
        return np.interp(dist, along, x), np.interp(dist, along, y)

    px, py = at(d)
    ax, ay = at(d - TANGENT_HALF_SPAN_M)
    bx, by = at(d + TANGENT_HALF_SPAN_M)
    norm = np.hypot(bx - ax, by - ay)
    return d, px / kx, py / M_PER_DEG_LAT, (bx - ax) / norm, (by - ay) / norm


@dataclass
class Section:
    id: str
    label: str
    start: str  # what is at the first station, in words
    end: str
    waypoints: list
    places: list  # [{"name", "km"}]
    dist_km: np.ndarray  # (n,)
    rows: np.ndarray  # (n,) native grid row of each station
    cols: np.ndarray
    lon: np.ndarray
    lat: np.ndarray
    east: np.ndarray  # line direction at each station (unit vector)
    north: np.ndarray
    h: np.ndarray  # bathymetry at each station [m]

    @property
    def n(self) -> int:
        return len(self.rows)


def build_section(spec: dict, lon: np.ndarray, lat: np.ndarray, mask: np.ndarray, h: np.ndarray) -> Section:
    """Stations for one line: the grid cell nearest each sample, in order,
    each cell once. Refuses a line that crosses land."""
    d, slon, slat, east, north = sample_line(spec["waypoints"])
    rows = np.abs(lat[:, None] - slat[None, :]).argmin(axis=0)
    cols = np.abs(lon[:, None] - slon[None, :]).argmin(axis=0)
    # Where cells are wider than the step, two samples share a cell
    keep = np.concatenate([[True], (np.diff(rows) != 0) | (np.diff(cols) != 0)])
    d, rows, cols, east, north = d[keep], rows[keep], cols[keep], east[keep], north[keep]
    on_land = ~mask[rows, cols]
    if on_land.any():
        k = int(np.flatnonzero(on_land)[0])
        raise ValueError(
            f"section {spec['id']!r} crosses land {d[k] / 1000:.0f} km along, "
            f"at {lat[rows[k]]:.4f} N {lon[cols[k]]:.4f} E"
        )
    cell_lon, cell_lat = lon[cols], lat[rows]
    places = []
    kx = M_PER_DEG_LON * np.cos(np.radians(cell_lat.mean()))
    for place in spec.get("places", []):
        off = np.hypot((cell_lon - place["lon"]) * kx, (cell_lat - place["lat"]) * M_PER_DEG_LAT)
        k = int(off.argmin())
        # A name belongs on the axis only if the line really passes the place
        if off[k] > 20_000:
            raise ValueError(f"{place['name']} is {off[k] / 1000:.0f} km from section {spec['id']!r}")
        places.append({"name": place["name"], "km": float(d[k] / 1000)})
    return Section(
        id=spec["id"],
        label=spec["label"],
        start=spec["from"],
        end=spec["to"],
        waypoints=spec["waypoints"],
        places=places,
        dist_km=d / 1000,
        rows=rows,
        cols=cols,
        lon=cell_lon,
        lat=cell_lat,
        east=east,
        north=north,
        h=h[rows, cols].astype(np.float64),
    )


def layer_depths(h, zeta, hc: float, s: np.ndarray, cs: np.ndarray, vtransform: int) -> np.ndarray:
    """Depth below the sea surface [m, positive down] of each s-level at each
    station: shape (stations, levels), levels ordered bottom -> surface like
    the model's.

    ROMS has two formulas for the height z of a level; the files say which
    in `Vtransform`. With S the stretched coordinate (-1 at the bottom, 0 at
    the surface):
      1:  z = hc s + (h - hc) Cs + zeta (1 + (hc s + (h - hc) Cs) / h)
      2:  z = zeta + (zeta + h) (hc s + h Cs) / (hc + h)
    """
    h = np.asarray(h, dtype=np.float64)[:, None]
    zeta = np.asarray(zeta, dtype=np.float64)[:, None]
    s, cs = np.asarray(s)[None, :], np.asarray(cs)[None, :]
    if vtransform == 1:
        z0 = hc * s + (h - hc) * cs
        z = z0 + zeta * (1 + z0 / h)
    elif vtransform == 2:
        z = zeta + (zeta + h) * (hc * s + h * cs) / (hc + h)
    else:
        raise ValueError(f"unknown Vtransform {vtransform}")
    return zeta - z


def along_section(u_west, u_east, v_south, v_north, east, north) -> np.ndarray:
    """Velocity along the line at the stations, positive towards the line's
    end, from the velocities on the four faces of each station's cell.

    The model's grid is staggered: u (eastward on this unrotated grid) sits
    on the west and east faces of a cell and v (northward) on the south and
    north faces, at the same s-level. The value at the cell's centre is the
    mean of the two faces; a face against land carries no flow."""
    u = face_mean(u_west, u_east)
    v = face_mean(v_south, v_north)
    return u * east[:, None] + v * north[:, None]


def face_mean(a, b) -> np.ndarray:
    """Velocity at a cell's centre from its two opposite faces. A face
    against land (NaN) carries no flow. Shared with the currents step."""
    return 0.5 * (np.nan_to_num(a) + np.nan_to_num(b))


def unrotated_axes(f) -> tuple[np.ndarray, np.ndarray]:
    """(lon of each column, lat of each row) of a model file, after checking
    that u is east and v is north. That holds only on an unrotated grid:
    every row one latitude, every column one longitude, no rotation angle in
    the file, and the u and v points on the cell faces."""
    lon2, lat2 = f["lon_rho"][:], f["lat_rho"][:]
    assert np.ptp(lon2, axis=0).max() == 0 and np.ptp(lat2, axis=1).max() == 0, "grid is not plaid"
    assert "angle" not in f or np.abs(f["angle"][:]).max() < 1e-6, "grid is rotated"
    lon, lat = lon2[0], lat2[:, 0]
    # u and v points sit on the cell faces, half a cell from the centres
    assert np.allclose(f["lon_u"][0], (lon[:-1] + lon[1:]) / 2) and np.allclose(f["lat_u"][:, 0], lat)
    assert np.allclose(f["lat_v"][:, 0], (lat[:-1] + lat[1:]) / 2) and np.allclose(f["lon_v"][0], lon)
    return lon, lat


# ------------------------------------------------------------------ reading


def chunk_groups(rows: np.ndarray, cols: np.ndarray, chunks: tuple[int, int]):
    """Points grouped by the horizontal chunk they fall in:
    [(row slice, col slice, indices into rows/cols)], each slice the bounding
    box of the group's points (always inside one chunk)."""
    key = (rows // chunks[0]) * 1_000_000 + cols // chunks[1]
    out = []
    for k in np.unique(key):
        idx = np.flatnonzero(key == k)
        r, c = rows[idx], cols[idx]
        out.append((slice(int(r.min()), int(r.max()) + 1), slice(int(c.min()), int(c.max()) + 1), idx))
    return out


def read_points(dataset, rows: np.ndarray, cols: np.ndarray) -> np.ndarray:
    """All levels of a (time, s, eta, xi) variable at the given points, as
    (points, levels) with fill values turned into NaN. One read per
    horizontal chunk: HDF5 inflates each chunk it touches once per read, so
    picking points one at a time would inflate the same chunk over and over."""
    out = np.empty((len(rows), dataset.shape[1]), np.float32)
    for rs, cs, idx in chunk_groups(rows, cols, dataset.chunks[2:]):
        block = dataset[0, :, rs, cs]
        out[idx] = block[:, rows[idx] - rs.start, cols[idx] - cs.start].T
    return np.where(np.abs(out) > FILL_THRESHOLD, np.nan, out)


def chunks_needed(dataset, rows: np.ndarray, cols: np.ndarray) -> tuple[int, int, int]:
    """(chunks touched, their compressed bytes, bytes of all chunks)."""
    wanted = {(int(r), int(c)) for r, c in zip(rows // dataset.chunks[2], cols // dataset.chunks[3])}
    count = size = total = 0
    for k in range(dataset.id.get_num_chunks()):
        info = dataset.id.get_chunk_info(k)
        total += info.size
        if (info.chunk_offset[2] // dataset.chunks[2], info.chunk_offset[3] // dataset.chunks[3]) in wanted:
            count += 1
            size += info.size
    return count, size, total


_sections: list[Section] | None = None
_cache: Path | None = None

TRACERS = ["temp", "salt", "oxygen"]


def _init(sections: list[Section], cache: Path) -> None:
    global _sections, _cache
    _sections, _cache = sections, cache


def _stations(sections: list[Section]) -> tuple[np.ndarray, np.ndarray]:
    return np.concatenate([s.rows for s in sections]), np.concatenate([s.cols for s in sections])


def cache_dir(sections: list[Section]) -> Path:
    """Cached months are only good for the stations they were read at."""
    rows, cols = _stations(sections)
    tag = hashlib.sha1(np.stack([rows, cols]).astype("<i4").tobytes()).hexdigest()[:10]
    return CACHE_DIR / "sections" / tag


def read_month(f, sections: list[Section]) -> dict[str, np.ndarray]:
    """Every station of every section from one open monthly file:
    (stations, levels) per tracer and for the along-section velocity, and
    the sea surface height."""
    rows, cols = _stations(sections)
    east = np.concatenate([s.east for s in sections])
    north = np.concatenate([s.north for s in sections])
    out = {name: read_points(f[name], rows, cols) for name in TRACERS}
    # u[j, i] is the face between cells (j, i) and (j, i + 1); v[j, i]
    # between (j, i) and (j + 1, i)
    out["along"] = along_section(
        read_points(f["u"], rows, cols - 1),
        read_points(f["u"], rows, cols),
        read_points(f["v"], rows - 1, cols),
        read_points(f["v"], rows, cols),
        east,
        north,
    ).astype(np.float32)
    out["zeta"] = f["zeta"][0][rows, cols].astype(np.float32)
    return out


def _month_file(cache: Path, ym: tuple[int, int]) -> Path:
    return cache / f"{ym[0]}_{ym[1]:02d}.npz"


def fetch_month(ym: tuple[int, int]) -> tuple[int, int]:
    assert _sections is not None and _cache is not None
    path = _month_file(_cache, ym)
    if not path.exists():
        data = read_month(open_remote(month_path(*ym)), _sections)
        path.parent.mkdir(parents=True, exist_ok=True)
        # Written under another name first, so an interrupted run never
        # leaves half a file that the next run would trust.
        tmp = path.with_suffix(f".{os.getpid()}.tmp")
        with open(tmp, "wb") as out:
            np.savez(out, **data)
        tmp.replace(path)
    return ym


# ----------------------------------------------------------------- checking


def nice_range(lo: float, hi: float, step: float) -> list[float]:
    return [float(np.floor(lo / step) * step), float(np.ceil(hi / step) * step)]


def color_ranges(monthly: np.ndarray, clim: np.ndarray, step: float) -> tuple[list[float], float]:
    """Colour range for the values (1st to 99th percentile, rounded outward)
    and for the anomalies (99th percentile of their size)."""
    lo, hi = np.percentile(monthly, [1, 99])
    anomaly = monthly - clim[np.arange(len(monthly)) % 12]
    return nice_range(lo, hi, step), float(np.ceil(np.percentile(np.abs(anomaly), 99) / step) * step)


def check_against_source(sections: list[Section], ym: tuple[int, int], frame: int, factor: float) -> dict[str, float]:
    """Compare what was written with values read from the source a different
    way: one station of each section, read point by point with plain h5py
    indexing (no chunk grouping), and the velocity rebuilt from the four
    faces. Also the layer depths against the file's own z_rho. Returns the
    largest difference per quantity."""
    f = open_remote(month_path(*ym))
    worst = {name: 0.0 for name in [*VARIABLES, "depth"]}
    for s in sections:
        k = s.n // 2
        r, c = int(s.rows[k]), int(s.cols[k])
        depths = np.frombuffer(gzip.decompress((OUT / s.id / "depths.bin.gz").read_bytes()), "<f4").reshape(s.n, LAYERS)
        # z_rho is height above the model's datum; ours is depth below the
        # mean surface, so they differ by that month's sea surface height
        worst["depth"] = max(worst["depth"], float(np.abs(depths[k] - (float(f["zeta"][0, r, c]) - f["z_rho"][0, :, r, c])).max()))

        def clean(a):
            return np.where(np.abs(a) > FILL_THRESHOLD, 0.0, a)

        u = 0.5 * (clean(f["u"][0, :, r, c - 1]) + clean(f["u"][0, :, r, c]))
        v = 0.5 * (clean(f["v"][0, :, r - 1, c]) + clean(f["v"][0, :, r, c]))
        truth = {
            "temp": f["temp"][0, :, r, c],
            "salt": f["salt"][0, :, r, c],
            "oxygen": np.clip(f["oxygen"][0, :, r, c] * factor, 0, None),
            "along": u * s.east[k] + v * s.north[k],
        }
        for name, (_, _, enc) in VARIABLES.items():
            q = unshuffle16(gzip.decompress((OUT / s.id / f"{name}.bin.gz").read_bytes())).reshape(-1, s.n, LAYERS)
            worst[name] = max(worst[name], float(np.abs(enc.decode(q[frame, k]) - truth[name]).max()))
    return worst


# --------------------------------------------------------------------- main


def load_definitions() -> list[dict]:
    return json.loads(DEFINITIONS.read_text())


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--workers", type=int, default=6)
    parser.add_argument("--months", type=int, default=None, help="only the first N months (for testing)")
    args = parser.parse_args()

    t0 = time.time()
    months = [(y, m) for y in YEARS for m in range(1, 13)][: args.months]
    first = open_remote(month_path(*months[0]))

    # Velocities are projected with u as east and v as north
    lon, lat = unrotated_axes(first)

    sections = [build_section(spec, lon, lat, first["mask_rho"][:] > 0, first["h"][:]) for spec in load_definitions()]
    vtransform = int(first["Vtransform"][()])
    hc = float(first["hc"][()])
    s_rho, cs_r = first["s_rho"][:], first["Cs_r"][:]
    assert len(s_rho) == LAYERS and s_rho[0] < s_rho[-1] < 0, "s_rho is not bottom -> surface"
    units, units_from = oxygen_units(first)
    factor = mg_per_litre_factor(units)
    for s in sections:
        print(f"{s.id}: {s.n} stations over {s.dist_km[-1]:.0f} km, sea floor {s.h.min():.0f} to {s.h.max():.0f} m")
    print(f"Vtransform {vtransform}, hc {hc} m; oxygen in {units!r} (from {units_from}), x {factor} -> mg/L")

    rows, cols = _stations(sections)
    needed = total = 0
    for name, r, c in [("temp", rows, cols), ("salt", rows, cols), ("oxygen", rows, cols)]:
        n, size, _ = chunks_needed(first[name], r, c)
        needed, total = needed + size, total + n
    for name, r, c in [("u", np.r_[rows, rows], np.r_[cols - 1, cols]), ("v", np.r_[rows - 1, rows], np.r_[cols, cols])]:
        n, size, _ = chunks_needed(first[name], r, c)
        needed, total = needed + size, total + n
    print(f"{total} chunks of 5 variables per month, {human(needed)} in {month_path(*months[0])}")

    cache = cache_dir(sections)
    todo = [ym for ym in months if not _month_file(cache, ym).exists()]
    print(f"{len(todo)} months to fetch ({len(months) - len(todo)} cached)")
    with ProcessPoolExecutor(args.workers, initializer=_init, initargs=(sections, cache)) as pool:
        for i, (y, m) in enumerate(pool.map(fetch_month, todo)):
            if (i + 1) % 12 == 0 or i + 1 == len(todo):
                print(f"  {i + 1}/{len(todo)}: {month_path(y, m)} ({time.time() - t0:.0f}s)", flush=True)

    # (months, stations, levels) per variable, all sections side by side
    data = {name: [] for name in [*VARIABLES, "zeta"]}
    for ym in months:
        with np.load(_month_file(cache, ym)) as month:
            for name in data:
                data[name].append(month[name])
    stacked = {name: np.stack(v).astype(np.float64) for name, v in data.items()}
    stacked["oxygen"] *= factor
    for name in VARIABLES:
        assert np.isfinite(stacked[name]).all(), f"{name} has gaps at water stations"
    mean_zeta = stacked["zeta"].mean(axis=0)

    total_bytes = 0
    manifest_sections = []
    start = 0
    for s in sections:
        sl = slice(start, start + s.n)
        start += s.n
        # Depths below the mean sea surface over the whole period: the
        # surface moves by centimetres from month to month, the layers with it
        depths = layer_depths(s.h, mean_zeta[sl], hc, s_rho, cs_r, vtransform)
        total_bytes += write_gz(OUT / s.id / "depths.bin.gz", depths.astype("<f4").tobytes())
        files, ranges, anomaly_ranges = {}, {}, {}
        for name, (_, _, enc) in VARIABLES.items():
            monthly = stacked[name][:, sl]
            # Climatological months, from whole years only
            whole = monthly[: len(monthly) // 12 * 12]
            clim = whole.reshape(-1, 12, s.n, LAYERS).mean(axis=0) if len(whole) else monthly[:0]
            # The model's oxygen dips a hair below zero in places; like the
            # hypoxia step, store that as zero. Anything else out of range
            # would be a mistake in the encoding.
            outside = float(np.mean((monthly < enc.min) | (monthly > enc.max)))
            if outside:
                print(f"  {s.id} {name}: {monthly.min():.3f}..{monthly.max():.3f}, {outside:.4%} of values clipped")
            assert outside < 1e-3 and (name == "oxygen" or outside == 0), (name, monthly.min(), monthly.max())
            monthly = np.clip(monthly, enc.min, enc.max)
            files[name] = f"{s.id}/{name}.bin.gz"
            total_bytes += write_gz(OUT / files[name], shuffle16(enc.encode(np.concatenate([monthly, clim]))))
            if len(clim):
                step = {"temp": 0.5, "salt": 0.5, "oxygen": 0.5, "along": 0.05}[name]
                ranges[name], anomaly_ranges[name] = color_ranges(monthly, clim, step)
        manifest_sections.append(
            {
                "id": s.id,
                "label": s.label,
                "from": s.start,
                "to": s.end,
                "stationCount": s.n,
                "lengthKm": float(s.dist_km[-1]),
                "km": [round(float(v), 2) for v in s.dist_km],
                "lon": [float(v) for v in s.lon],
                "lat": [float(v) for v in s.lat],
                # water depth under the mean sea surface
                "seabed": [round(float(v), 1) for v in s.h + mean_zeta[sl]],
                "places": s.places,
                "depths": f"{s.id}/depths.bin.gz",
                "files": files,
                "ranges": ranges,
                "anomalyRanges": anomaly_ranges,
            }
        )

    climatology = 12 if len(months) >= 12 else 0
    write_json(
        OUT / "manifest.json",
        {
            "title": "Water-column sections, monthly means",
            "model": "cas7_t0_x4b",
            "sources": {"means": "averages/monthly_mean_YYYY_MM.nc"},
            "start": {"year": months[0][0], "month": months[0][1]},
            "monthCount": len(months),
            # frames after the months: the mean January, February, ...
            "climatologyFrames": climatology,
            "layers": LAYERS,
            "layerOrder": "bottom-to-surface",
            "vertical": {"Vtransform": vtransform, "hc": hc},
            "variables": {
                name: {"label": label, "units": unit, "encoding": enc.to_json()}
                for name, (label, unit, enc) in VARIABLES.items()
            },
            "sections": manifest_sections,
        },
    )

    check_month = min(len(months) - 1, 7)  # an August when there is one
    worst = check_against_source(sections, months[check_month], check_month, factor)
    print(
        f"cross-check against {month_path(*months[check_month])}, read point by point: largest differences "
        + ", ".join(f"{k} {v:.5f}" for k, v in worst.items())
    )
    # Tracers and velocity differ only by quantizing; the depths by the
    # month's sea surface standing a few centimetres from its long-term mean,
    # which stretches the water column by that much.
    assert max(worst["temp"], worst["salt"], worst["oxygen"], worst["along"]) < 1e-3, worst
    assert worst["depth"] < 0.5, worst
    print(f"wrote {human(total_bytes)} to {OUT} in {time.time() - t0:.0f}s")


if __name__ == "__main__":
    main()
