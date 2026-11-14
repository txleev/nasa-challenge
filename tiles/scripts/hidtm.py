"""HiRISE 1 m DTMs (DTEEC, areoid heights) for each region's HiRISE focus box -> tmp/hidtm-<id>_merc.tif.

The DEM build (quickstart.sh / dem.sh via hrsc_regions) adds them as z11-15 terrain tiles, with that region's
HRSC 50 m DEM underneath so tiles that are only partly covered by HiRISE do not fall back to the 2 km global DEM.
Products are found via ODE (pt=DTM) and every DTM touching the focus box is used, up to regions.json
"hirise": {"dtm_max": 4}; the one covering the focus centre is drawn last (on top). One download at a time.
"""
import json, os, subprocess, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import ode  # noqa: E402

WORK = Path("/work")
RAW, TMP = WORK / "raw" / "hidtm", WORK / "tmp"
MARS_LONGLAT = "+proj=longlat +R=3396190 +no_defs"
RES_DEG = 1.0 / 59274.6  # 1 m in degrees on Mars
Z15_512 = 2 * 20037508.342789244 / (512 * 2 ** 15)  # 2.39 m Earth-frame = 1.27 m Mars at the equator
NODATA = "-3.4028226550889045e+38"  # HiRISE DTM missing-data value


def log(m):
    print(f"[hidtm] {m}", file=sys.stderr, flush=True)


def sh(cmd):
    subprocess.run(["bash", "-c", f"source /work/scripts/common.sh; {cmd}"], check=True)


def lon(v):
    v = float(v)
    return v - 360 if v > 180 else v


def main():
    RAW.mkdir(parents=True, exist_ok=True)
    only = os.environ.get("REGION")
    for reg in json.loads((WORK / "regions.json").read_text()):
        rid, cfg = reg["id"], reg.get("hirise") or {}
        if "focus" not in cfg or (only and rid != only):
            continue
        merc = TMP / f"hidtm-{rid}_merc.tif"
        if merc.exists():
            log(f"{rid}: have {merc.name}")
            continue
        w, s, e, n = cfg["focus"]
        cx, cy = (w + e) / 2, (s + n) / 2
        prods = [p for p in ode.search(RAW / f"_ode_{rid}.json", "MRO", "HIRISE", "DTM", cfg["focus"])
                 if p["pdsid"].startswith("DTEEC")]

        def covers(p):
            return lon(p["Westernmost_longitude"]) <= cx <= lon(p["Easternmost_longitude"]) and \
                float(p["Minimum_latitude"]) <= cy <= float(p["Maximum_latitude"])
        # Lowest priority first (gdalwarp: later inputs overwrite earlier). Centre-covering + newer last.
        prods.sort(key=lambda p: (covers(p), p["pdsid"]))
        prods = prods[-int(cfg.get("dtm_max", 4)):]
        log(f"{rid}: using {[p['pdsid'] for p in prods]}")
        imgs = []
        for p in prods:
            url, kb = ode.file_url(p, ".IMG")
            if not url:
                continue
            log(f"  {Path(url).name}: {kb / 1e6:.2f} GB")
            sh(f"download '{url}' '{RAW / Path(url).name}'")
            imgs.append(str(RAW / Path(url).name))
        if not imgs:
            log(f"{rid}: no DTM found")
            continue
        geo = TMP / f"hidtm-{rid}_geo.tif"
        sh(f"gdalwarp -overwrite -t_srs '{MARS_LONGLAT}' -te {w} {s} {e} {n} -tr {RES_DEG} {RES_DEG} -r bilinear "
           f"-srcnodata {NODATA} -dstnodata -32768 -ot Float32 \"${{WARP_PERF[@]}}\" \"${{GTIFF_CO[@]}}\" {' '.join(imgs)} {geo}")
        sh(f"MERC_CLIP=0 MERC_TR={Z15_512} to_merc {geo} {merc} -srcnodata -32768 -dstnodata -32768")
        geo.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
