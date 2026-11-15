"""Mission heatmap layers -> /work/processed/<site>/*.png + /work/processed/layers.json (data contract).

Inputs are the Web-Mercator rasters the basemap build already made (tmp/*_merc.tif, Mars lon/lat relabelled as
EPSG:3857, i.e. MapLibre's frame). PNGs stay on that Mercator grid so MapLibre/Leaflet image overlays line up exactly.

  slope_<site>         HRSC 50 m DEM over the region bbox            (tmp/hrsc-<site>_merc.tif)
  slope_<site>_detail  HiRISE 1 m DTM over the HiRISE focus box       (tmp/hidtm-<site>_merc.tif)
  radiation            global modelled GCR dose from elevation        (tmp/dem-qs_merc.tif or tmp/dem_merc.tif)

Slope is computed in true Mars metres: a Mercator pixel of r Earth-frame metres spans r*cos(lat)*R_mars/R_earth.
PNGs are downsampled with MAX pooling (a steep spot never disappears at low resolution — conservative for hazard).
"""
import json, math, sys
from pathlib import Path

import numpy as np
from osgeo import gdal, osr

sys.path.insert(0, str(Path(__file__).parent))
from atmo_common import upsert_layers  # noqa: E402

gdal.UseExceptions()
WORK = Path("/work")
TMP, OUT = WORK / "tmp", WORK / "processed"
R_MARS, R_EARTH = 3_396_190.0, 6_378_137.0
WORLD = math.pi * R_EARTH
MAX_PX = 2048
ALPHA = 200

VIRIDIS = ["#440154", "#472c7a", "#3b518b", "#2c718e", "#21908d", "#27ad81", "#5cc863", "#aadc32", "#fde725"]
CIVIDIS = ["#00204d", "#00336f", "#39486b", "#575d6d", "#707173", "#8a8779", "#a69d75", "#c4b56c", "#e4cf5b", "#ffea46"]

# --- Radiation model (surface GCR dose equivalent, solar quiet) -------------------------------------------
# Calibration: Curiosity RAD at Gale, 0.64 ± 0.12 mSv/day dose equivalent (0.21 mGy/day absorbed),
# Hassler et al. 2014, Science 343, doi:10.1126/science.1244797. Gale rover elevation ≈ -4500 m (MOLA areoid).
# Shielding: column mass ∝ surface pressure ∝ exp(-h / H), H = 11.1 km. Dose ∝ pressure^-BETA.
# BETA = 0.3 is an ASSUMPTION chosen so lowest (Hellas, -8 km) to highest (Olympus, +21 km) terrain differ by ~2×,
# the spread of NASA/JPL's MARIE+MOLA estimate map (PIA03480, 10-20 rem/yr). Labelled "modelled" in the UI.
DOSE_REF_MSV_DAY, H_REF_M, SCALE_H_M, BETA = 0.64, -4500.0, 11_100.0, 0.3


def dose_msv_day(h):
    return DOSE_REF_MSV_DAY * np.exp(BETA * (h - H_REF_M) / SCALE_H_M)


def log(m):
    print(f"[layers] {m}", file=sys.stderr, flush=True)


def ramp(anchors, t):
    """t in 0..1 (array) -> uint8 RGB via linear interpolation between hex anchors."""
    rgb = np.array([[int(h[i:i + 2], 16) for i in (1, 3, 5)] for h in anchors], dtype=np.float64)
    pos = np.clip(t, 0, 1) * (len(anchors) - 1)
    i = np.minimum(pos.astype(int), len(anchors) - 2)
    f = (pos - i)[..., None]
    return (rgb[i] * (1 - f) + rgb[i + 1] * f).round().astype(np.uint8)


def ramp_hex(anchors, t):
    r, g, b = ramp(anchors, np.array([t]))[0]
    return f"#{r:02x}{g:02x}{b:02x}"


def read_merc(path, max_px=None):
    """-> (heights float64 with NaN, x0, y_top, res_x, res_y). Optionally read through overviews to <= max_px."""
    ds = gdal.Open(str(path))
    if max_px and max(ds.RasterXSize, ds.RasterYSize) > max_px:
        k = max(ds.RasterXSize, ds.RasterYSize) / max_px
        ds = gdal.Translate("/vsimem/r.tif", ds, width=round(ds.RasterXSize / k), height=round(ds.RasterYSize / k),
                            resampleAlg="average")
    b = ds.GetRasterBand(1)
    a = b.ReadAsArray().astype(np.float64)
    nd = b.GetNoDataValue()
    if nd is not None:
        a[a == nd] = np.nan
    a[a < -20000] = np.nan
    gt = ds.GetGeoTransform()
    return a, gt[0], gt[3], gt[1], abs(gt[5])


def merc_lat(y):
    return np.degrees(2 * np.arctan(np.exp(y / R_EARTH)) - np.pi / 2)


def bounds_of(x0, y_top, rx, ry, w, h):
    """Leaflet-style [[lat_s, lon_w], [lat_n, lon_e]] (contract)."""
    lon_w, lon_e = x0 / WORLD * 180, (x0 + rx * w) / WORLD * 180
    lat_n, lat_s = merc_lat(y_top), merc_lat(y_top - ry * h)
    return [[round(float(lat_s), 5), round(float(lon_w), 5)], [round(float(lat_n), 5), round(float(lon_e), 5)]]


def slope_deg(z, y_top, rx, ry):
    rows = y_top - (np.arange(z.shape[0]) + 0.5) * ry
    k = np.cos(np.radians(merc_lat(rows))) * R_MARS / R_EARTH  # Earth-frame metres -> Mars ground metres
    gy = np.gradient(z, axis=0) / (ry * k)[:, None]
    gx = np.gradient(z, axis=1) / (rx * k)[:, None]
    return np.degrees(np.arctan(np.hypot(gx, gy))), float(rx * k.mean())


def pool_max(a, max_px):
    f = math.ceil(max(a.shape) / max_px)
    if f <= 1:
        return a, 1
    h, w = (a.shape[0] // f) * f, (a.shape[1] // f) * f
    with np.errstate(all="ignore"):
        import warnings
        warnings.simplefilter("ignore", RuntimeWarning)
        return np.nanmax(a[:h, :w].reshape(h // f, f, w // f, f), axis=(1, 3)), f


def write_png(values, vmin, vmax, anchors, path):
    """8-bit paletted PNG (index 0 = transparent no-data, 1..255 = ramp): ~4x smaller than RGBA, same look."""
    t = np.clip((values - vmin) / (vmax - vmin), 0, 1)
    idx = np.where(np.isnan(values), 0, 1 + np.round(np.nan_to_num(t) * 254)).astype(np.uint8)
    lut = ramp(anchors, np.linspace(0, 1, 255))
    ct = gdal.ColorTable()
    ct.SetColorEntry(0, (0, 0, 0, 0))
    for i, (r, g, b) in enumerate(lut, start=1):
        ct.SetColorEntry(i, (int(r), int(g), int(b), ALPHA))
    h, w = values.shape
    mem = gdal.GetDriverByName("MEM").Create("", w, h, 1, gdal.GDT_Byte)
    band = mem.GetRasterBand(1)
    band.WriteArray(idx)
    band.SetRasterColorTable(ct)
    band.SetRasterColorInterpretation(gdal.GCI_PaletteIndex)
    path.parent.mkdir(parents=True, exist_ok=True)
    gdal.GetDriverByName("PNG").CreateCopy(str(path), mem, options=["ZLEVEL=9"])
    log(f"  {path.relative_to(OUT)}: {w}x{h}, {path.stat().st_size / 1e6:.2f} MB")


SLOPE_STOPS = [(0, "flat"), (5, "gentle"), (15, "steep for landing"), (25, "very steep"), (35, "cliff / scarp")]
SLOPE_MAX = 35


MARS_LONGLAT = "+proj=longlat +R=3396190 +no_defs"
HIRISE_DTM_NODATA = -3.4028226550889045e+38


def to_ref_grid(src, ref, nodata=None):
    """Warp one source DTM onto the merc grid of `ref` (same relabel trick as common.sh to_merc). NaN = no data."""
    gt, w, h = ref.GetGeoTransform(), ref.RasterXSize, ref.RasterYSize
    mx0, my1 = gt[0], gt[3]
    mx1, my0 = mx0 + gt[1] * w, my1 + gt[5] * h
    lon0, lon1 = mx0 / WORLD * 180 - 0.05, mx1 / WORLD * 180 + 0.05
    lat0, lat1 = float(merc_lat(my0)) - 0.05, float(merc_lat(my1)) + 0.05
    src_ds = gdal.Open(str(src))
    res = abs(src_ds.GetGeoTransform()[1]) / (math.pi * R_MARS / 180)  # native metres -> degrees
    kw = {"srcNodata": nodata} if nodata is not None else {}
    geo = gdal.Warp("/vsimem/geo.tif", src_ds, dstSRS=MARS_LONGLAT, outputBounds=(lon0, lat0, lon1, lat1),
                    xRes=res, yRes=res, resampleAlg="bilinear", dstNodata=-32768, outputType=gdal.GDT_Float32, **kw)
    geo.SetProjection("EPSG:4326")  # relabel only
    m = gdal.Warp("/vsimem/m.tif", geo, dstSRS="EPSG:3857", outputBounds=(mx0, my0, mx1, my1), width=w, height=h,
                  resampleAlg="bilinear", srcNodata=-32768, dstNodata=-32768, outputType=gdal.GDT_Float32)
    a = m.GetRasterBand(1).ReadAsArray().astype(np.float64)
    geo = m = None
    gdal.Unlink("/vsimem/geo.tif"), gdal.Unlink("/vsimem/m.tif")
    a[a < -20000] = np.nan
    return a


def erode(a, n):
    """Grow the NaN mask by n px so resampled strip edges never create fake slopes."""
    bad = np.isnan(a)
    for _ in range(n):
        b = bad.copy()
        b[1:] |= bad[:-1]; b[:-1] |= bad[1:]; b[:, 1:] |= bad[:, :-1]; b[:, :-1] |= bad[:, 1:]
        bad = b
    out = a.copy()
    out[bad] = np.nan
    return out


def box3(z):
    """3x3 mean (NaN-propagating): 1 m DTM -> ~3 m slope baseline, the scale landing/driving hazards are judged at."""
    p = np.pad(z, 1, constant_values=np.nan)
    return sum(p[i:i + z.shape[0], j:j + z.shape[1]] for i in range(3) for j in range(3)) / 9


def source_dtms(site, detail, ref):
    """Individual DTMs behind a merged region raster, lowest priority first. [] = merged raster is seamless."""
    gt, w, h = ref.GetGeoTransform(), ref.RasterXSize, ref.RasterYSize
    lon0, lon1 = gt[0] / WORLD * 180, (gt[0] + gt[1] * w) / WORLD * 180
    lat1, lat0 = float(merc_lat(gt[3])), float(merc_lat(gt[3] + gt[5] * h))
    if detail:
        files = sorted((WORK / "raw" / "hidtm").glob("DTEEC_*.IMG"))
    else:
        reg = next(r for r in json.loads((WORK / "regions.json").read_text()) if r["id"] == site)
        if (reg.get("hrsc") or {}).get("mosaic"):
            return []  # HMC-30 mosaic: already seamless
        files = [f for f in (WORK / "raw" / "hrsc").iterdir() if f.name.lower().endswith("_da4.img")]
    out = []
    for f in files:
        ds = gdal.Open(str(f))
        sgt, sw, sh_ = ds.GetGeoTransform(), ds.RasterXSize, ds.RasterYSize
        srs = ds.GetSpatialRef()
        dst = osr.SpatialReference()
        dst.ImportFromProj4(MARS_LONGLAT)
        dst.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
        srs.SetAxisMappingStrategy(osr.OAMS_TRADITIONAL_GIS_ORDER)
        tr = osr.CoordinateTransformation(srs, dst)
        corners = [(sgt[0] + i * sgt[1] * sw, sgt[3] + j * sgt[5] * sh_) for i in (0, 0.5, 1) for j in (0, 0.5, 1)]
        pts = [tr.TransformPoint(x, y)[:2] for x, y in corners]
        xs = [((p[0] + 180) % 360) - 180 for p in pts]
        ys = [p[1] for p in pts]
        if min(xs) <= lon1 and max(xs) >= lon0 and min(ys) <= lat1 and max(ys) >= lat0:
            out.append((f, abs(ds.GetGeoTransform()[1])))
    # Same priority as the height mosaic: hrsc.py = coarsest first; hidtm.py = name order (centre-covering last ≈ fine).
    out.sort(key=lambda t: (-t[1], t[0].name))
    return [f for f, _ in out]


def slope_layer(site, title, path, lid, detail):
    z, x0, y_top, rx, ry = read_merc(path)
    ref = gdal.Open(str(path))
    srcs = source_dtms(site, detail, ref)
    if srcs:
        # Slope per source DTM, then mosaic the SLOPES: strips with different height offsets leave no fake seam cliffs.
        s = np.full(z.shape, np.nan)
        for f in srcs:
            a = erode(to_ref_grid(f, ref, HIRISE_DTM_NODATA if detail else None), 2)
            if detail:
                a = box3(a)
            si, px_m = slope_deg(a, y_top, rx, ry)
            s = np.where(np.isnan(si), s, si)
            log(f"  {f.name}: {100 * float((~np.isnan(si)).mean()):.0f} % of grid")
    else:
        s, px_m = slope_deg(box3(z) if detail else z, y_top, rx, ry)
    pooled, f = pool_max(s, 1600)  # keeps each slope PNG under ~2 MB
    write_png(pooled, 0, SLOPE_MAX, VIRIDIS, OUT / site / f"{lid}.png")
    valid = s[~np.isnan(s)]
    p95 = float(np.percentile(valid, 95)) if valid.size else float("nan")
    log(f"  {lid}: ground px {px_m:.1f} m, 95th pct slope {p95:.1f}°, >15°: {100 * (valid > 15).mean():.1f} %")
    src = ("HiRISE DTMs (NASA/JPL/University of Arizona), 1 m, via NASA PDS" if detail else
           "HRSC DTM (ESA/DLR/FU Berlin; DLR HMC-30 or PDS level-4), 50 m")
    return {
        "id": f"slope_{site}{'_detail' if detail else ''}",
        "title": f"Slope — {title}{' (landing-area detail)' if detail else ''}",
        "description": ("How steep the ground is at 1–2 m scale around the landing area; yellow patches are too steep to land on or drive across."
                        if detail else
                        "How steep the ground is; flat (purple) is safe to land and drive, yellow is too steep."),
        "kind": "heatmap", "site": site, "units": "deg",
        "legend": {"palette": "viridis",
                   "stops": [{"value": v, "color": ramp_hex(VIRIDIS, v / SLOPE_MAX), "label": l} for v, l in SLOPE_STOPS]},
        "source": src,
        "confidence": "Medium",
        "confidence_reason": (f"~{px_m:.1f} m stereo DTMs, slope over ~3 m; shown at the steepest value per {f}×{f} block. "
                              "DTM quality varies between image pairs: grainy patches overstate slope by a few degrees. "
                              "Boulders under ~2 m are not resolved." if detail else
                              f"~{px_m:.0f} m ground pixels: real slopes at rover scale (metres) are often steeper. "
                              f"Shown at the steepest value per {f}×{f} block."
                              + (" Single-orbit HRSC strips: slope computed per strip, so strip joins add no fake cliffs."
                                 if srcs else "")),
        "png": f"{site}/{lid}.png", "bounds": bounds_of(x0, y_top, rx, ry, z.shape[1] // f * f, z.shape[0] // f * f),
        "tile_url": None, "geojson": None, "default_visible": not detail,
    }


def radiation_layer():
    src = TMP / "dem_merc.tif" if (TMP / "dem_merc.tif").exists() else TMP / "dem-qs_merc.tif"
    z, x0, y_top, rx, ry = read_merc(src, MAX_PX)
    d = dose_msv_day(z)
    lo, hi = 0.55, 1.3  # fixed legend: covers Hellas floor (~0.60) to Olympus summit (~1.28)
    write_png(d, lo, hi, VIRIDIS, OUT / "radiation.png")
    for name, h in [("Hellas floor", -7150), ("Jezero floor", -2570), ("Gale (RAD)", -4500), ("Arcadia Planitia", -3800), ("Olympus Mons", 21229)]:
        log(f"  dose at {name} ({h} m): {float(dose_msv_day(h)):.2f} mSv/day")
    stops = [(0.6, "lowest (Hellas basin)"), (0.64, "Gale — measured by Curiosity"), (0.9, "highlands / Tharsis"), (1.3, "volcano summits")]
    return {
        "id": "radiation", "title": "Radiation dose (modelled)",
        "description": ("Estimated daily cosmic-ray dose at the surface; low places get less because there is more air overhead. "
                        "For scale: about 0.64 mSv/day at Gale, roughly 200× a typical day on Earth."),
        "kind": "heatmap", "site": None, "units": "mSv/day",
        "legend": {"palette": "viridis",
                   "stops": [{"value": v, "color": ramp_hex(VIRIDIS, (v - lo) / (hi - lo)), "label": l} for v, l in stops]},
        "source": ("Model: Curiosity RAD dose equivalent 0.64 mSv/day at Gale (Hassler et al. 2014, Science) scaled with "
                   "atmospheric shielding from MOLA–HRSC elevation (USGS); spread matched to NASA/JPL PIA03480"),
        "confidence": "Low",
        "confidence_reason": ("Calibrated at one measured site; elevation scaling is an assumption (±~20 %). Quiet-sun "
                              "galactic cosmic rays only — solar storms add short spikes (see space-weather strip)."),
        "png": "radiation.png", "bounds": bounds_of(x0, y_top, rx, ry, z.shape[1], z.shape[0]),
        "tile_url": None, "geojson": None, "default_visible": False,
    }


def main():
    regions = json.loads((WORK / "regions.json").read_text())
    layers = []
    for r in regions:
        rid = r["id"]
        log(f"{rid}")
        if (TMP / f"hrsc-{rid}_merc.tif").exists():
            layers.append(slope_layer(rid, r["name"], TMP / f"hrsc-{rid}_merc.tif", "slope", False))
        if (TMP / f"hidtm-{rid}_merc.tif").exists():
            layers.append(slope_layer(rid, r["name"], TMP / f"hidtm-{rid}_merc.tif", "slope_detail", True))
    log("radiation (global)")
    layers.append(radiation_layer())
    assert sum(l["default_visible"] for l in layers) <= 5
    upsert_layers([to_registry(l) for l in layers])
    log(f"registry updated ({len(layers)} layers) -> pipeline_web/public/data/layers.json")


def to_registry(l):
    """Internal layer dict -> layer-registry entry (pipeline_web/public/data/layers.json, schema from the missions/atmosphere prompt).
    PNGs stay under data/processed (copied to pipeline_web/public/data/processed by `make -C tiles layers`)."""
    (s, w), (n, e) = l["bounds"]
    stops = l["legend"]["stops"]
    if l["id"] == "radiation":
        missions = ["msl", "mgs", "mex", "odyssey"]
    else:
        missions = ["mro"] if l["id"].endswith("_detail") else ["mex"]
    return {
        "id": l["id"], "title": l["title"], "group": "Hazards", "kind": "raster-colorized", "missions": missions,
        "source": {"url": f"data/processed/{l['png']}", "format": "png", "bounds": [w, s, e, n]},
        "legend": {"unit": l["units"], "colormap": l["legend"]["palette"], "min": stops[0]["value"], "max": stops[-1]["value"],
                   "labels": [{"value": x["value"], "label": x["label"]} for x in stops]},
        "opacity": 0.75, "minzoom": 0, "maxzoom": 18, "attribution": l["source"], "info": l["description"],
        "confidence": l["confidence"], "confidence_reason": l["confidence_reason"], "site": l["site"],
        "defaultVisible": l["default_visible"],
    }


if __name__ == "__main__":
    main()
