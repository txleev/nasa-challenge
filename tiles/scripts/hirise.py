"""HiRISE 25 cm imagery for each region's focus area -> out/hirise-<id>.pmtiles (z13-18, WebP).

regions.json "hirise": {"focus": [w, s, e, n], "count": 2, "ids": ["ESP_..._RED", ...]}
  ids    explicit RDR products (optional). Otherwise the best `count` RED images are picked via ODE:
         those that cover the focus centre first, then lowest emission angle (least oblique), then newest.
Files: hirise.lpl.arizona.edu/PDS/RDR (map-projected JP2, ~0.5-2.5 GB each), downloaded one at a time.
Updates pipeline_web/public/data/regions.generated.json with hiriseUrl / hiriseBbox.
"""
import json, os, subprocess, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import ode  # noqa: E402
from osgeo import gdal  # noqa: E402

gdal.UseExceptions()
WORK = Path("/work")
RAW, TMP, OUT, WEB = WORK / "raw" / "hirise", WORK / "tmp", WORK / "out", WORK / "webdata"
MARS_LONGLAT = "+proj=longlat +R=3396190 +no_defs"
RES_DEG = 0.25 / 59274.6  # 25 cm in degrees on Mars
Z18_256 = 2 * 20037508.342789244 / (256 * 2 ** 18)  # 0.597 m Earth-frame = 0.318 m Mars


def log(m):
    print(f"[hirise] {m}", file=sys.stderr, flush=True)


def sh(cmd):
    subprocess.run(["bash", "-c", f"source /work/scripts/common.sh; {cmd}"], check=True)


def pick(prods, focus, count):
    cx, cy = (focus[0] + focus[2]) / 2, (focus[1] + focus[3]) / 2

    def lon(v):
        v = float(v)
        return v - 360 if v > 180 else v

    def covers(p):
        try:
            return lon(p["Westernmost_longitude"]) <= cx <= lon(p["Easternmost_longitude"]) and \
                float(p["Minimum_latitude"]) <= cy <= float(p["Maximum_latitude"])
        except (KeyError, ValueError):
            return False

    red = [p for p in prods if p["pdsid"].upper().endswith("_RED") and float(p.get("Map_scale") or 1) <= 0.26]
    red.sort(key=lambda p: (not covers(p), float(p.get("Emission_angle") or 90), p.get("Observation_time", "")[::-1]))
    return red[:count]


def main():
    RAW.mkdir(parents=True, exist_ok=True)
    only = os.environ.get("REGION")
    gen_path = WEB / "regions.generated.json"
    generated = {r["id"]: r for r in json.loads(gen_path.read_text())} if gen_path.exists() else {}
    for reg in json.loads((WORK / "regions.json").read_text()):
        rid, cfg = reg["id"], reg.get("hirise")
        if not cfg or (only and rid != only):
            continue
        focus = cfg["focus"]
        name = f"hirise-{rid}"
        pm = OUT / f"{name}.pmtiles"
        if not pm.exists():
            prods = ode.search(RAW / f"_ode_{rid}.json", "MRO", "HIRISE", "RDRV11", focus)
            chosen = [p for p in prods if p["pdsid"] in cfg.get("ids", [])] or pick(prods, focus, cfg.get("count", 2))
            log(f"{rid}: {len(prods)} RDRs in focus, using {[p['pdsid'] for p in chosen]}")
            jp2s = []
            for p in chosen:
                url, kb = ode.file_url(p, "_RED.JP2")
                lbl, _ = ode.file_url(p, "_RED.LBL")
                log(f"  {Path(url).name}: {kb / 1e6:.2f} GB")
                sh(f"download '{url}' '{RAW / Path(url).name}'")
                sh(f"download '{lbl}' '{RAW / Path(lbl).name}'")
                # Open via the PDS .LBL (it points at the JP2): GDAL misreads the GeoJP2 box of HiRISE RDRs as
                # lat_0=15/lat_ts=0 instead of lat_ts=15, which shifts Jezero to ~81E 34N. The label is correct.
                jp2s.append(RAW / Path(lbl).name)
            if not jp2s:
                continue
            # 10-bit RED -> 8-bit, 0.5-99.5 % stretch PER IMAGE (PSP and ESP strips have different DN levels; a
            # shared stretch washed one out at Gale). 0 = frame fill, excluded from the histogram.
            def stretch(path):
                ds = gdal.Open(str(path))  # keep ds alive while the band is used
                band = ds.GetRasterBand(1)
                mn, mx = band.ComputeRasterMinMax(True)
                mn = max(mn, 1)
                hist = band.GetHistogram(mn, mx, 1024, False, True)
                tot, acc, lo, hi = sum(hist), 0, mn, mx
                for i, c in enumerate(hist):
                    acc += c
                    if acc < 0.005 * tot:
                        lo = mn + (i + 1) * (mx - mn) / 1024
                    if acc < 0.995 * tot:
                        hi = mn + (i + 1) * (mx - mn) / 1024
                return lo, hi
            w, s, e, n = focus
            geo = TMP / f"{name}_geo.tif"
            # 8-bit VRT per image (0 stays no-data), then one warp; best image (first in `chosen`) goes last = on top.
            vrts = []
            for j in reversed(jp2s):
                v = TMP / f"{j.stem}_8bit.vrt"
                lo, hi = stretch(j)
                log(f"  {j.stem}: stretch {lo:.0f}-{hi:.0f}")
                sh(f"gdal_translate -q -of VRT -ot Byte -scale {lo} {hi} 1 255 -a_nodata 0 {j} {v}")
                vrts.append(str(v))
            sh(f"GDAL_NUM_THREADS=ALL_CPUS gdalwarp -overwrite -t_srs '{MARS_LONGLAT}' -te {w} {s} {e} {n} "
               f"-tr {RES_DEG} {RES_DEG} -r bilinear -srcnodata 0 -dstalpha \"${{WARP_PERF[@]}}\" \"${{GTIFF_CO[@]}}\" "
               f"{' '.join(vrts)} {geo}")
            sh(f"MERC_CLIP=0 MERC_TR={Z18_256} to_merc {geo} {TMP / (name + '_merc.tif')} -r bilinear")
            sh(f"image_tiles {TMP / (name + '_merc.tif')} {name} '2 4 8 16 32'")
            geo.unlink(missing_ok=True)
        if rid in generated and pm.exists():
            generated[rid].update(hiriseUrl=pm.name, hiriseBbox=focus, hiriseMinZoom=13, hiriseMaxZoom=18)
    if generated:
        gen_path.write_text(json.dumps(list(generated.values()), indent=2) + "\n")


if __name__ == "__main__":
    main()
