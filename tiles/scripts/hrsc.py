"""HRSC 50 m terrain for each region -> tmp/hrsc-<id>_merc.tif (EPSG:3857 on the z10 512-px grid).
The DEM build (dem.sh / quickstart.sh) then adds these as z9-10 tiles inside the global terrain set.

Source per region (regions.json "hrsc"):
  {"mosaic": "<GeoTIFF URL>"}  e.g. DLR HMC-30 da5 tile, read through /vsicurl for the bbox only
  {} or missing                 single-orbit HRSC level-4 DTMs (*_DA4.IMG, areoid heights) found via ODE
Heights stay relative to the MOLA areoid, the same datum as the global MOLA-HRSC blend.
"""
import json, os, subprocess, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import ode  # noqa: E402
from osgeo import gdal  # noqa: E402

WORK = Path("/work")
RAW, TMP = WORK / "raw" / "hrsc", WORK / "tmp"
MARS_LONGLAT = "+proj=longlat +R=3396190 +no_defs"
RES_DEG = 50 / 59274.6  # 50 m in degrees on Mars
Z10_512 = 2 * 20037508.342789244 / (512 * 2 ** 10)  # 76.44 m Earth-frame


def log(m):
    print(f"[hrsc] {m}", file=sys.stderr, flush=True)


def sh(cmd):
    subprocess.run(["bash", "-c", f"source /work/scripts/common.sh; {cmd}"], check=True)


def main():
    RAW.mkdir(parents=True, exist_ok=True)
    only = os.environ.get("REGION")
    for reg in json.loads((WORK / "regions.json").read_text()):
        rid, (w, s, e, n) = reg["id"], reg["bbox"]
        if only and rid != only:
            continue
        merc = TMP / f"hrsc-{rid}_merc.tif"
        if merc.exists():
            log(f"{rid}: have {merc.name}")
            continue
        cfg = reg.get("hrsc") or {}
        if cfg.get("skip"):
            continue
        geo = TMP / f"hrsc-{rid}_geo.tif"
        te = f"-te {w} {s} {e} {n} -te_srs '{MARS_LONGLAT}'"
        if cfg.get("mosaic"):
            log(f"{rid}: windowed read of {cfg['mosaic']}")
            sh(f"gdalwarp -overwrite -t_srs '{MARS_LONGLAT}' {te} -tr {RES_DEG} {RES_DEG} -r bilinear "
               f"-dstnodata -32768 -ot Float32 \"${{GTIFF_CO[@]}}\" /vsicurl/{cfg['mosaic']} {geo}")
        else:
            prods = [p for p in ode.search(RAW / f"_ode_{rid}.json", "MEX", "HRSC", "DTMRDR", [w, s, e, n])
                     if p["pdsid"].upper().endswith("_DA4.IMG")]
            log(f"{rid}: {len(prods)} DA4 strips")
            if not prods:
                continue
            paths = []
            for p in prods:
                url, kb = ode.file_url(p, "_da4.img")
                dest = RAW / Path(url).name
                sh(f"download '{url}' '{dest}'")
                paths.append(dest)
            # Coarsest first so finer strips (later inputs) win where they overlap.
            paths.sort(key=lambda q: -abs(gdal.Open(str(q)).GetGeoTransform()[1]))
            sh(f"gdalwarp -overwrite -t_srs '{MARS_LONGLAT}' {te} -tr {RES_DEG} {RES_DEG} -r bilinear "
               f"-dstnodata -32768 -ot Float32 \"${{GTIFF_CO[@]}}\" {' '.join(map(str, paths))} {geo}")
        sh(f"MERC_CLIP=0 MERC_TR={Z10_512} to_merc {geo} {merc} -srcnodata -32768 -dstnodata -32768")
        geo.unlink(missing_ok=True)
        log(f"{rid}: wrote {merc.name}")


if __name__ == "__main__":
    main()
