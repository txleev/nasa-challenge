"""Terrain-RGB (Mapbox encoding, lossless WebP) tile writer using GDAL + numpy only. Replaces rio-rgbify.

Why: rio-rgbify encodes at 0.1 m and resamples encoded values. Here every zoom is resampled
from real elevations (average when shrinking, bilinear when enlarging). Heights are then quantised
to Q * 0.1 m steps (default Q=16 -> 1.6 m), which compresses several times better and is far below
the 50-200 m horizontal resolution of the sources.

Usage (inside the mars-tiles image, system python):
  python3 demtiles.py OUT.mbtiles --global merc.tif --gmax 8 \
      [--region id:merc.tif:zmin:zmax ...] [--q 16]

Region DEMs (e.g. HRSC 50 m) add tiles at zmin..zmax inside their footprint; pixels the region DEM
does not cover are filled from the global DEM, so there are no holes or seams. Outside regions
MapLibre falls back to the parent tiles (terrain searches up for loaded DEM tiles).
All inputs must already be in EPSG:3857 (relabelled Mars, see common.sh::to_merc).
"""
import argparse, math, os, sqlite3, sys, uuid
from multiprocessing import Pool

import numpy as np
from osgeo import gdal

gdal.UseExceptions()
gdal.SetConfigOption("GDAL_CACHEMAX", "512")
TILE = 512
WORLD = 20037508.342789244
BASE, STEP = -10000.0, 0.1


def log(m):
    print(f"[demtiles] {m}", file=sys.stderr, flush=True)


def warp_strip(src, z, y, x0, x1, alg):
    """Elevation (float32, NaN = no data) for tiles x0..x1-1 of row y at zoom z."""
    res = 2 * WORLD / (TILE * 2 ** z)
    minx, maxx = -WORLD + x0 * TILE * res, -WORLD + x1 * TILE * res
    maxy = WORLD - y * TILE * res
    miny = maxy - TILE * res
    ds = gdal.Warp(f"/vsimem/{uuid.uuid4().hex}.tif", src, format="GTiff", outputBounds=(minx, miny, maxx, maxy),
                   width=(x1 - x0) * TILE, height=TILE, resampleAlg=alg, outputType=gdal.GDT_Float32,
                   dstNodata=float("nan"), multithread=False)
    a = ds.GetRasterBand(1).ReadAsArray()
    path = ds.GetDescription()
    ds = None
    gdal.Unlink(path)
    return a


def encode_tile(h, q):
    code = np.round((h.astype(np.float64) - BASE) / STEP / q) * q
    code = np.clip(code, 0, 2 ** 24 - 1).astype(np.uint32)
    mem = gdal.GetDriverByName("MEM").Create("", TILE, TILE, 3, gdal.GDT_Byte)
    for i, shift in enumerate((16, 8, 0)):
        mem.GetRasterBand(i + 1).WriteArray(((code >> shift) & 255).astype(np.uint8))
    # Lossless WebP: ~35% smaller than PNG for the same codes, decoded exactly by browsers.
    name = f"/vsimem/{uuid.uuid4().hex}.webp"
    gdal.GetDriverByName("WEBP").CreateCopy(name, mem, options=["LOSSLESS=TRUE", "QUALITY=100"])
    f = gdal.VSIFOpenL(name, "rb")
    gdal.VSIFSeekL(f, 0, 2)
    size = gdal.VSIFTellL(f)
    gdal.VSIFSeekL(f, 0, 0)
    data = gdal.VSIFReadL(1, size, f)
    gdal.VSIFCloseL(f)
    gdal.Unlink(name)
    return data


def src_res(path):
    ds = gdal.Open(path)
    return abs(ds.GetGeoTransform()[1])


def do_row(job):
    z, y, x0, x1, glob, region, q = job
    res = 2 * WORLD / (TILE * 2 ** z)
    alg_g = "average" if res > src_res(glob) * 1.01 else "bilinear"
    h = warp_strip(glob, z, y, x0, x1, alg_g)
    if region:
        # region = "base.tif+top.tif": stacked, later rasters win (e.g. HRSC 50 m under HiRISE 1 m).
        for path in region.split("+"):
            alg_r = "average" if res > src_res(path) * 1.01 else "bilinear"
            r = warp_strip(path, z, y, x0, x1, alg_r)
            has_r = ~np.isnan(r)  # last (top) raster decides which tiles are written
            h = np.where(has_r, r, h)
    h = np.nan_to_num(h, nan=0.0)  # only outside ±85° or true holes; 0 m = datum
    out = []
    for i, x in enumerate(range(x0, x1)):
        if region and not has_r[:, i * TILE:(i + 1) * TILE].any():
            continue  # parent tile already covers it
        out.append((z, x, y, encode_tile(h[:, i * TILE:(i + 1) * TILE], q)))
    return out


def tile_range(path, z):
    ds = gdal.Open(path)
    gt = ds.GetGeoTransform()
    minx, maxy = gt[0], gt[3]
    maxx, miny = minx + gt[1] * ds.RasterXSize, maxy + gt[5] * ds.RasterYSize
    n = 2 ** z
    span = 2 * WORLD / n
    tx = lambda v: min(n - 1, max(0, int(math.floor((v + WORLD) / span))))
    ty = lambda v: min(n - 1, max(0, int(math.floor((WORLD - v) / span))))
    return tx(minx), tx(maxx - 1e-6), ty(maxy - 1e-6), ty(miny)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("out")
    ap.add_argument("--global", dest="glob", required=True)
    ap.add_argument("--gmax", type=int, required=True)
    ap.add_argument("--region", action="append", default=[], help="id:merc.tif[+top.tif]:zmin|auto:zmax")
    ap.add_argument("--q", type=int, default=16, help="global height step in 0.1 m units (16 = 1.6 m)")
    ap.add_argument("--rq", type=int, default=2, help="regional height step (2 = 0.2 m): 50 m DEMs need it for true slopes")
    ap.add_argument("--jobs", type=int, default=os.cpu_count())
    a = ap.parse_args()

    jobs = []
    for z in range(a.gmax + 1):
        n = 2 ** z
        step = max(1, min(n, 32))  # tiles per strip: bounds memory to ~32*512*512*4 B
        jobs += [(z, y, x0, min(n, x0 + step), a.glob, None, a.q) for y in range(n) for x0 in range(0, n, step)]
    zmax = a.gmax
    for spec in a.region:
        rid, path, zmin, zmx = spec.split(":")
        # zmin "auto" = right above the global max, so the pyramid has no gap (else z7-8 would be missing in regions).
        for z in range((a.gmax + 1) if zmin == "auto" else int(zmin), int(zmx) + 1):
            x0, x1, y0, y1 = tile_range(path.split("+")[-1], z)
            jobs += [(z, y, xs, min(x1 + 1, xs + 32), a.glob, path, a.rq) for y in range(y0, y1 + 1) for xs in range(x0, x1 + 1, 32)]
            log(f"region {rid} z{z}: x {x0}-{x1}, y {y0}-{y1}")
        zmax = max(zmax, int(zmx))

    if os.path.exists(a.out):
        os.remove(a.out)
    db = sqlite3.connect(a.out)
    db.executescript("CREATE TABLE metadata (name text, value text); CREATE TABLE tiles (zoom_level integer, tile_column integer, tile_row integer, tile_data blob);")
    meta = {"name": os.path.basename(a.out), "format": "webp", "type": "baselayer", "minzoom": "0", "maxzoom": str(zmax),
            "bounds": "-180,-85.0511,180,85.0511", "description": f"Mars terrain-RGB (mapbox encoding), {TILE}px, {a.q * STEP:.1f} m steps"}
    db.executemany("INSERT INTO metadata VALUES (?,?)", meta.items())
    count = size = 0
    with Pool(a.jobs) as pool:
        for i, tiles in enumerate(pool.imap_unordered(do_row, jobs, chunksize=1)):
            for z, x, y, data in tiles:
                db.execute("INSERT INTO tiles VALUES (?,?,?,?)", (z, x, 2 ** z - 1 - y, data))
                count += 1
                size += len(data)
            if i % 200 == 0:
                db.commit()
                log(f"{i}/{len(jobs)} strips, {count} tiles, {size / 1e6:.0f} MB")
    db.execute("CREATE UNIQUE INDEX tile_index ON tiles (zoom_level, tile_column, tile_row)")
    db.commit()
    db.close()
    log(f"done: {count} tiles, {size / 1e6:.1f} MB, avg {size / max(count, 1) / 1e3:.1f} KB")


if __name__ == "__main__":
    main()
