"""Shared helpers for atmosphere / mission data: binary grids + the layer registry (pipeline_web/public/data/layers.json).

Binary grid (pipeline_web/src/layers/binGrid.ts reads it):
  <name>.bin   little-endian Float32, row-major, rows north -> south, one or more frames back to back
  index.json   {"grid": {lon0, dlon, nlon, lat0, dlat, nlat, scale, offset, nodata, unit},
                "file": "<template with {t} {lt} {alt}>", "frames_per_file": n,
                "time": {...}, "localTime": {...}?, "altitude": {...}?, "source": ..., "attribution": ...}
  lon0/lat0 = centre of the first (north-west) cell; dlon > 0 eastward, dlat > 0 southward. value = raw*scale+offset.
"""
import json
import os
from pathlib import Path

import numpy as np

WEB = Path("/work/webdata")  # = pipeline_web/public/data
REGISTRY = WEB / "layers.json"
NODATA = -9999.0


def write_frames(path: Path, frames):
    """frames: array (..., nlat, nlon) north->south. NaN -> NODATA."""
    a = np.asarray(frames, dtype=np.float32)
    a = np.where(np.isfinite(a), a, NODATA).astype("<f4")
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".bin.part")
    tmp.write_bytes(a.tobytes(order="C"))
    os.replace(tmp, path)


def grid_header(lon, lat, unit, scale=1.0, offset=0.0):
    """lon ascending (deg E, -180..180), lat descending (north first)."""
    lon, lat = np.asarray(lon, float), np.asarray(lat, float)
    assert lat[0] > lat[-1], "rows must run north -> south"
    return {"lon0": float(lon[0]), "dlon": float(lon[1] - lon[0]), "nlon": int(lon.size),
            "lat0": float(lat[0]), "dlat": float(lat[0] - lat[1]), "nlat": int(lat.size),
            "scale": scale, "offset": offset, "nodata": NODATA, "unit": unit}


def write_index(path: Path, index: dict):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(index, separators=(",", ":")) + "\n")


def upsert_layers(entries):
    """Insert or replace registry entries by id; keeps every other layer untouched."""
    reg = json.loads(REGISTRY.read_text()) if REGISTRY.exists() else {"layers": []}
    by_id = {e["id"]: e for e in entries}
    out = [by_id.pop(l["id"], l) for l in reg["layers"]]
    out += list(by_id.values())
    REGISTRY.write_text(json.dumps({"layers": out}, indent=1, ensure_ascii=False) + "\n")


SEASON_LABELS = [  # Ls -> plain-language northern-hemisphere season
    (0, "N spring equinox"), (90, "N summer solstice"), (180, "N autumn equinox"), (270, "N winter solstice"),
]


# --- downloads (profiles / stations): 20 s timeout, 2 retries with backoff, cached under /work/raw ---
import re as _re
import sys as _sys
import time as _time
import urllib.request as _ur

UA = {"User-Agent": "mars-mission-planner/0.1 (hackathon research tool)"}


def http_get(url: str, timeout=20, tries=3) -> bytes:
    for i in range(tries):
        try:
            with _ur.urlopen(_ur.Request(url, headers=UA), timeout=timeout) as r:
                return r.read()
        except Exception as e:  # noqa: BLE001
            if i == tries - 1:
                raise
            print(f"  retry {url}: {e}", file=_sys.stderr, flush=True)
            _time.sleep(3 * (i + 1))


def fetch_cached(url: str, path: Path, timeout=60) -> Path:
    """Download once to path (atomic); later runs reuse it."""
    if path.exists() and path.stat().st_size > 0:
        return path
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".part")
    tmp.write_bytes(http_get(url, timeout=timeout))
    os.replace(tmp, path)
    return path


def hrefs(url: str) -> list:
    """Entries of an Apache-style directory listing (no sort links, no parent)."""
    html = http_get(url).decode("utf-8", "replace")
    return [h for h in _re.findall(r'href="([^"?#]+)"', html) if not h.startswith("/") and not h.startswith("http")]


def write_json(path: Path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, separators=(",", ":"), ensure_ascii=False) + "\n")
