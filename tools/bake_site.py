"""Bake one site pack: the elevation grid, greyscale photo and colour tint for one surface map.

    GDAL_HTTP_VERSION=1.1 .venv/bin/python -I tools/bake_site.py olympus-mons|jezero|gale

Reads tools/sites.json and web/src/data/gazetteer.json, writes web/public/sites/<id>/
(meta.json, height.bin.gz, image.webp, tint.webp). Remote GeoTIFFs are read by byte range in small chunks, and every
finished chunk is cached under tools/cache/, so an interrupted run resumes where it stopped.
The layout is documented in web/src/engine/sitePack.ts.
"""

import gzip
import hashlib
import json
import math
import os
import sys
import time
from pathlib import Path

import numpy as np
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))  # `python -I` leaves out the script folder; this repository's root is trusted code

from tools.bake_global_image import fetch as fetch_trek_tile  # noqa: E402
from tools.bake_global_image import grid_size  # noqa: E402

os.environ.setdefault("GDAL_HTTP_VERSION", "1.1")

MARS_RADIUS_KM = 3389.5  # the radius the web app uses (web/src/engine/constants.ts)
KM_PER_DEGREE = 2 * math.pi * MARS_RADIUS_KM / 360
BUDGET_BYTES = 10 * 1024 * 1024
TREK_TILE = 256
TINT_SIZE = 256
SITES = ROOT / "tools" / "sites.json"
GAZETTEER = ROOT / "web" / "src" / "data" / "gazetteer.json"
OUT = ROOT / "web" / "public" / "sites"
CACHE = ROOT / "tools" / "cache" / "sites"
WEBP_QUALITIES = (86, 80, 74, 68, 62, 56, 50)


def region_bounds(lat: float, lon: float, region_km: float) -> dict:
    """The square (on the ground) map of `region_km` centred on lat/lon, in the app's longitude convention (-180..180)."""
    lat_span = region_km / KM_PER_DEGREE
    lon_span = lat_span / math.cos(math.radians(lat))
    return {
        "lat0": lat, "lon0": lon, "latSpanDeg": lat_span, "lonSpanDeg": lon_span,
        "latMin": lat - lat_span / 2, "latMax": lat + lat_span / 2,
        "lonMin": lon - lon_span / 2, "lonMax": lon + lon_span / 2,
    }


def quantize_heights(heights_m: np.ndarray) -> tuple[np.ndarray, float, float]:
    """Heights in metres to uint16 over their own min..max. Returns (values, min_m, max_m)."""
    lo, hi = float(np.min(heights_m)), float(np.max(heights_m))
    if hi <= lo:
        hi = lo + 1.0  # a flat map still needs a valid range
    q = np.rint((heights_m.astype(np.float64) - lo) / (hi - lo) * 65535).astype(np.uint16)
    return q, lo, hi


def delta_encode(q: np.ndarray) -> np.ndarray:
    """Each row stores its first value, then the difference from the previous column (modulo 65536)."""
    out = q.copy()
    out[:, 1:] = (q[:, 1:].astype(np.int32) - q[:, :-1].astype(np.int32)) & 0xFFFF
    return out


def check_budget(paths: list[str], limit_bytes: int) -> None:
    """Raise ValueError, naming the files, when the pack is larger than the budget."""
    sizes = {str(p): os.path.getsize(p) for p in paths}
    if sum(sizes.values()) > limit_bytes:
        listing = ", ".join(f"{p} ({n / 1e6:.2f} MB)" for p, n in sorted(sizes.items(), key=lambda kv: -kv[1]))
        raise ValueError(f"pack is {sum(sizes.values()) / 1e6:.2f} MB, over the {limit_bytes / 1e6:.2f} MB budget: {listing}")


def source_window(geo: dict, bounds: dict) -> tuple[float, float, float, float]:
    """(col_off, row_off, width, height) in pixels of the region inside a source raster, fractional.

    `geo` holds width, height, gdal (the six GDAL geotransform numbers) and geographic; projected rasters also need
    radius_m, lon0 (central meridian, degrees east) and lat_ts (standard parallel). Raises ValueError when the region
    is not fully inside the file.
    """
    c, a, _, f, _, e = geo["gdal"]
    corners = []
    for lat in (bounds["latMin"], bounds["latMax"]):
        for lon in (bounds["lonMin"], bounds["lonMax"]):
            if geo["geographic"]:
                x = lon % 360 if c >= 0 else lon
                y = lat
            else:
                d_lon = (lon - geo["lon0"] + 180) % 360 - 180
                x = geo["radius_m"] * math.radians(d_lon) * math.cos(math.radians(geo["lat_ts"]))
                y = geo["radius_m"] * math.radians(lat)
            corners.append(((x - c) / a, (y - f) / e))
    cols, rows = [p[0] for p in corners], [p[1] for p in corners]
    col0, col1, row0, row1 = min(cols), max(cols), min(rows), max(rows)
    if col0 < 0 or row0 < 0 or col1 > geo["width"] or row1 > geo["height"]:
        raise ValueError(f"source does not cover the region (window cols {col0:.0f}..{col1:.0f}, rows {row0:.0f}..{row1:.0f} of {geo['width']}x{geo['height']})")
    return col0, row0, col1 - col0, row1 - row0


def _geo_of(ds) -> tuple[dict, float]:
    """Describe an open rasterio dataset for source_window. Returns (geo, native_metres_per_pixel)."""
    import re

    wkt = ds.crs.to_wkt()
    radius = float(re.search(r'SPHEROID\["[^"]*",([0-9.]+)', wkt).group(1))
    geo = {"width": ds.width, "height": ds.height, "gdal": ds.transform.to_gdal(), "geographic": ds.crs.is_geographic}
    if ds.crs.is_geographic:
        return geo, abs(ds.transform.e) * math.radians(1) * radius
    def param(name: str, default: float) -> float:
        m = re.search(rf'PARAMETER\["{name}",\s*([-0-9.]+)', wkt)
        return float(m.group(1)) if m else default
    geo.update(radius_m=radius, lon0=param("central_meridian", 0.0), lat_ts=param("standard_parallel_1", 0.0))
    return geo, abs(ds.transform.e)


def _cache_key(*parts) -> str:
    return hashlib.sha1(repr(parts).encode()).hexdigest()[:12]


def file_extent(geo: dict) -> dict:
    """Latitude and longitude limits of a source raster, longitude in the app's convention (-180..180)."""
    c, a, _, f, _, e = geo["gdal"]
    x0, x1 = c, c + a * geo["width"]
    y0, y1 = f, f + e * geo["height"]
    if geo["geographic"]:
        lon_min, lon_max, lat_min, lat_max = x0, x1, min(y0, y1), max(y0, y1)
    else:
        scale = geo["radius_m"] * math.cos(math.radians(geo["lat_ts"]))
        lon_min, lon_max = geo["lon0"] + math.degrees(x0 / scale), geo["lon0"] + math.degrees(x1 / scale)
        lat_min, lat_max = math.degrees(min(y0, y1) / geo["radius_m"]), math.degrees(max(y0, y1) / geo["radius_m"])
    if (lon_min + lon_max) / 2 > 180:  # east longitudes past 180 are west longitudes in the app
        lon_min, lon_max = lon_min - 360, lon_max - 360
    return {"latMin": lat_min, "latMax": lat_max, "lonMin": lon_min, "lonMax": lon_max}


def _read_rows(url: str, window, out_rows: int, out_cols: int, resampling, nodata) -> np.ndarray:
    """One remote read with a fresh dataset open and retries. NaN where the file has no data."""
    import rasterio

    for attempt in range(8):
        try:
            with rasterio.open(url) as ds:
                band = ds.read(1, window=window, out_shape=(out_rows, out_cols), resampling=resampling, out_dtype="float32")
            break
        except Exception as error:  # remote reads fail intermittently, see the spike notes
            if attempt == 7:
                raise RuntimeError(f"{url}: read failed: {error}") from error
            print(f"  retry {attempt + 1}: {str(error)[:80]}", file=sys.stderr)
            time.sleep(2 * (attempt + 1))
    if nodata is not None:
        band[band == np.float32(nodata)] = np.nan
    return band


def read_geotiff(urls: list[str], bounds: dict, out_size: int, cache_name: str) -> tuple[np.ndarray, float, float]:
    """Resample the region onto out_size x out_size float32 from one or more GeoTIFFs (NaN where nothing has data).

    Several files are mosaicked: each fills the part of the region it covers. Returns (grid, native_m_per_px of the
    first file, fraction_without_data). Reads about 128 source rows at a time, and caches finished chunks.
    """
    import rasterio
    from rasterio.enums import Resampling
    from rasterio.windows import Window

    out = np.full((out_size, out_size), np.nan, dtype=np.float32)
    native_first = None
    for url in urls:
        with rasterio.open(url) as ds:
            geo, native_m = _geo_of(ds)
            nodata = ds.nodata
        native_first = native_first or native_m
        ext = file_extent(geo)
        eps = 1e-9
        clipped = {
            "latMin": max(bounds["latMin"], ext["latMin"]) + eps, "latMax": min(bounds["latMax"], ext["latMax"]) - eps,
            "lonMin": max(bounds["lonMin"], ext["lonMin"]) + eps, "lonMax": min(bounds["lonMax"], ext["lonMax"]) - eps,
        }
        if clipped["latMax"] <= clipped["latMin"] or clipped["lonMax"] <= clipped["lonMin"]:
            continue
        # The part of the output grid this file fills (rows run north to south, columns west to east).
        i0 = round((bounds["latMax"] - clipped["latMax"]) / bounds["latSpanDeg"] * out_size)
        i1 = round((bounds["latMax"] - clipped["latMin"]) / bounds["latSpanDeg"] * out_size)
        j0 = round((clipped["lonMin"] - bounds["lonMin"]) / bounds["lonSpanDeg"] * out_size)
        j1 = round((clipped["lonMax"] - bounds["lonMin"]) / bounds["lonSpanDeg"] * out_size)
        if i1 <= i0 or j1 <= j0:
            continue
        col_off, row_off, w, h = source_window(geo, clipped)
        box_rows, box_cols = i1 - i0, j1 - j0
        resampling = Resampling.average if w >= box_cols else Resampling.bilinear
        step = max(1, round(128 * box_rows / h))  # output rows per chunk
        key = _cache_key(url, bounds["lat0"], bounds["lon0"], bounds["latSpanDeg"], out_size, i0, i1, j0, j1)
        folder = CACHE / f"{cache_name}_{key}"
        folder.mkdir(parents=True, exist_ok=True)
        for r0 in range(0, box_rows, step):
            r1 = min(box_rows, r0 + step)
            cached = folder / f"{r0:05d}.npy"
            if cached.exists():
                band = np.load(cached)
            else:
                window = Window(col_off, row_off + r0 * h / box_rows, w, (r1 - r0) * h / box_rows)
                band = _read_rows(url, window, r1 - r0, box_cols, resampling, nodata)
                np.save(cached, band)
            target = out[i0 + r0 : i0 + r1, j0:j1]
            out[i0 + r0 : i0 + r1, j0:j1] = np.where(np.isnan(band), target, band)
            print(f"  {cache_name}: {url.rsplit('/', 1)[-1]} rows {r1}/{box_rows}", file=sys.stderr)
    return out, native_first or 0.0, float(np.isnan(out).mean())


def _fetch_tile_patiently(row: int, col: int, zoom: int) -> Path:
    """Trek drops connections now and then; fetch() already retries, so retry that a few times more."""
    for attempt in range(5):
        try:
            return fetch_trek_tile(row, col, zoom)
        except RuntimeError as error:
            if attempt == 4:
                raise
            print(f"  trek tile {row}/{col}: {str(error)[:80]}, trying again", file=sys.stderr)
            time.sleep(5 * (attempt + 1))
    raise AssertionError("unreachable")


def read_trek(zoom: int, bounds: dict, out_size: int) -> Image.Image:
    """The region of the Trek colour mosaic at `zoom`, resampled to out_size square (RGB)."""
    columns, rows = grid_size(zoom)
    width, height = columns * TREK_TILE, rows * TREK_TILE
    x0, x1 = (bounds["lonMin"] + 180) / 360 * width, (bounds["lonMax"] + 180) / 360 * width
    y0, y1 = (90 - bounds["latMax"]) / 180 * height, (90 - bounds["latMin"]) / 180 * height
    c0, c1 = int(x0 // TREK_TILE), int(x1 // TREK_TILE)
    r0, r1 = int(y0 // TREK_TILE), int(y1 // TREK_TILE)
    if c0 < 0 or r0 < 0 or c1 >= columns or r1 >= rows:
        raise ValueError("Trek tiles do not cover the region")
    mosaic = Image.new("RGB", ((c1 - c0 + 1) * TREK_TILE, (r1 - r0 + 1) * TREK_TILE))
    for row in range(r0, r1 + 1):
        for col in range(c0, c1 + 1):
            with Image.open(_fetch_tile_patiently(row, col, zoom)) as tile:
                mosaic.paste(tile.convert("RGB"), ((col - c0) * TREK_TILE, (row - r0) * TREK_TILE))
    box = (x0 - c0 * TREK_TILE, y0 - r0 * TREK_TILE, x1 - c0 * TREK_TILE, y1 - r0 * TREK_TILE)
    return mosaic.resize((out_size, out_size), Image.LANCZOS, box=box)


def fill_missing(grid: np.ndarray) -> np.ndarray:
    """Replace NaN (no data) with the median of the rest so edge gaps do not become spikes."""
    if np.isnan(grid).any():
        grid = np.where(np.isnan(grid), np.nanmedian(grid), grid)
    return grid


def stretch_to_uint8(grid: np.ndarray) -> np.ndarray:
    lo, hi = np.nanpercentile(grid, [0.5, 99.5])
    if hi <= lo:
        hi = lo + 1
    return np.clip(np.rint((fill_missing(grid) - lo) / (hi - lo) * 255), 0, 255).astype(np.uint8)


def flatten_brightness(grid: np.ndarray, cells: int, strength: float) -> np.ndarray:
    """
    Even out large-scale brightness (mosaic seams, frames shot in different light) while keeping detail.
    The low-frequency field is the grid averaged into cells x cells blocks and smoothly upsampled; `strength`
    of it (relative to its median) is subtracted. strength 0 leaves the grid as it was.
    """
    if strength <= 0 or cells < 1:
        return grid
    filled = fill_missing(grid).astype(np.float32)
    h, w = filled.shape
    small = Image.fromarray(filled, "F").resize((cells, cells), Image.Resampling.BOX)
    low = np.asarray(small.resize((w, h), Image.Resampling.BILINEAR), dtype=np.float32)
    return filled - strength * (low - np.median(low))


def first_source(kind: str, sources: list[dict], bounds: dict, size: int, name: str):
    """Try each source in order. Returns (data, description) for the first that covers the region well enough."""
    problems = []
    for src in sources:
        try:
            if src["type"] == "trek":
                image = read_trek(src["zoom"], bounds, size)
                span_m = bounds["latSpanDeg"] * KM_PER_DEGREE * 1000
                native = 360 * KM_PER_DEGREE * 1000 / (columns_at(src["zoom"]) * TREK_TILE)
                return image, f"{src['label']} (Trek zoom {src['zoom']}, {native:.0f} m/px native, baked at {span_m / size:.1f} m/px)"
            urls = src.get("urls") or [src["url"]]
            grid, native_m, missing = read_geotiff(urls, bounds, size, name)
            if missing > 0.2:
                raise ValueError(f"{missing:.0%} of the region has no data")
            baked = bounds["latSpanDeg"] * KM_PER_DEGREE * 1000 / size
            note = f", {missing:.1%} no data filled" if missing > 0 else ""
            names = " + ".join(u.rsplit("/", 1)[-1] for u in urls)
            return grid, f"{src['label']} ({names}, {native_m:.0f} m/px native, baked at {baked:.1f} m/px{note})"
        except (ValueError, OSError, RuntimeError) as error:  # RuntimeError: a Trek tile that keeps failing
            problems.append(f"{src['label']}: {error}")
            print(f"  {kind}: skipping {src['label']}: {error}", file=sys.stderr)
    raise RuntimeError(f"no {kind} source covers the region: " + "; ".join(problems))


def columns_at(zoom: int) -> int:
    return grid_size(zoom)[0]


def write_webp_within(path: Path, array: np.ndarray, max_bytes: int) -> int:
    """Save a greyscale uint8 array as WebP at the highest quality that fits max_bytes. Returns the quality used."""
    image = Image.fromarray(array, "L")
    for quality in WEBP_QUALITIES:
        image.save(path, "WEBP", quality=quality, method=6)
        if path.stat().st_size <= max_bytes:
            return quality
    raise ValueError(f"{path} is still {path.stat().st_size / 1e6:.2f} MB at quality {WEBP_QUALITIES[-1]}")


def site_point(site_id: str, sites: dict, features: dict) -> dict:
    """Centre of a map: the site's anchor or Gazetteer point. A ring ("centreOf") is centred where its site is."""
    config = sites[site_id]
    if "centreOf" in config:
        return site_point(config["centreOf"], sites, features)
    return config.get("anchor", features[site_id])


def bake_site(site_id: str) -> None:
    sites = json.loads(SITES.read_text())
    config = sites[site_id]
    point = site_point(site_id, sites, json.loads(GAZETTEER.read_text())["features"])
    bounds = region_bounds(point["lat"], point["lon"], config["regionKm"])
    height_size, image_size = config["heightSize"], config["imageSize"]
    folder = OUT / site_id
    folder.mkdir(parents=True, exist_ok=True)
    print(f"{site_id}: {config['regionKm']} km around {point['lat']}, {point['lon']}", file=sys.stderr)

    heights, elevation_note = first_source("elevation", config["elevation"], bounds, height_size, f"{site_id}_elevation")
    if isinstance(heights, Image.Image):
        raise RuntimeError("elevation cannot come from an image source")
    heights = fill_missing(heights)
    quantised, lo, hi = quantize_heights(heights)
    print(f"  heights {lo:.0f}..{hi:.0f} m", file=sys.stderr)

    plain = gzip.compress(quantised.astype("<u2").tobytes(), 9)
    delta = gzip.compress(delta_encode(quantised).astype("<u2").tobytes(), 9)
    use_delta = len(delta) < len(plain)
    (folder / "height.bin.gz").write_bytes(delta if use_delta else plain)

    tint, tint_note = first_source("tint", config["tint"], bounds, TINT_SIZE, f"{site_id}_tint")
    tint.save(folder / "tint.webp", "WEBP", quality=88, method=6)

    imagery, imagery_note = first_source("imagery", config["imagery"], bounds, image_size, f"{site_id}_imagery")
    if isinstance(imagery, Image.Image):
        grey = np.asarray(imagery.convert("L"))
    else:
        if "flattenKm" in config:  # cells of about flattenKm across; their brightness differences are taken out
            imagery = flatten_brightness(imagery, max(1, round(config["regionKm"] / config["flattenKm"])), 1.0)
        grey = stretch_to_uint8(imagery)
    used = sum((folder / n).stat().st_size for n in ("height.bin.gz", "tint.webp")) + 2048  # 2 KB for meta.json
    quality = write_webp_within(folder / "image.webp", grey, BUDGET_BYTES - used)

    meta = {
        "id": site_id,
        "region": {k: bounds[k] for k in ("lat0", "lon0", "latSpanDeg", "lonSpanDeg")},
        "heightSize": height_size,
        "imageSize": image_size,
        "heightMinM": lo,
        "heightMaxM": hi,
        "exaggeration": config["exaggeration"],
        **({"encoding": "delta"} if use_delta else {}),
        "sources": {"elevation": elevation_note, "imagery": imagery_note, "tint": tint_note},
        "attribution": config["attribution"],
    }
    (folder / "meta.json").write_text(json.dumps(meta, indent=2) + "\n")
    names = ("meta.json", "height.bin.gz", "image.webp", "tint.webp")
    check_budget([str(folder / n) for n in names], BUDGET_BYTES)
    sizes = ", ".join(f"{n} {(folder / n).stat().st_size / 1e6:.2f} MB" for n in names)
    print(f"  wrote {folder.relative_to(ROOT)}: {sizes}; image quality {quality}, {'delta' if use_delta else 'plain'} heights", file=sys.stderr)


def main(argv: list[str]) -> None:
    known = json.loads(SITES.read_text())
    ids = [k for k in known if not k.startswith("_")]
    if len(argv) != 2 or argv[1] not in ids:
        sys.exit(f"usage: bake_site.py {'|'.join(ids)}")
    bake_site(argv[1])


if __name__ == "__main__":
    main(sys.argv)
