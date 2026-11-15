"""MRO MARCI Mars Daily Global Maps v2 (colour, 0.1°, 180W-180E / 90S-90N, CC0) -> out/atmo/marci/{t}.pmtiles.

Source: Wang & Gonzalez Abad (2021), Harvard Dataverse doi:10.7910/DVN/U3766S (tarballs per MARCI subphase group).
Days to build: tiles/marci_days.json  [{"t": "<id used in file name>", "member": "<path inside the tarball>",
"ls": <solar longitude>, "label": "<plain text>"}]. With no marci_days.json, the script lists the tarball members
(cached in raw/atmo/marci/_listing.txt) so days can be chosen. Reprojection = the base-map trick (common.sh to_merc).
"""
import json, subprocess, sys, tarfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from atmo_common import upsert_layers  # noqa: E402

RAW = Path("/work/raw/atmo/marci")
TAR = RAW / "png_K01_K11.tar.gz"
DAYS = Path("/work/marci_days.json")
TMP, OUT = Path("/work/tmp/marci"), Path("/work/out/atmo/marci")


def log(m):
    print(f"[marci] {m}", file=sys.stderr, flush=True)


def sh(cmd):
    subprocess.run(["bash", "-c", f"source /work/scripts/common.sh; {cmd}"], check=True)


def listing():
    cache = TMP / "_listing.txt"
    TMP.mkdir(parents=True, exist_ok=True)
    if not cache.exists():
        with tarfile.open(TAR, "r:gz") as t:
            cache.write_text("\n".join(m.name for m in t.getmembers() if m.isfile()) + "\n")
    return cache.read_text().split()


def main():
    names = listing()
    log(f"{TAR.name}: {len(names)} files; e.g. {names[:3]} ... {names[-2:]}")
    import collections, re as _re
    kinds = collections.Counter(_re.sub(r"day\d+", "dayNN", Path(n).name.split("_", 1)[1]) for n in names if "_" in Path(n).name)
    per = collections.Counter(Path(n).parts[1] for n in names if n.endswith(".png") and len(Path(n).parts) > 2)
    log(f"variants: {dict(kinds)}; png per subphase: {dict(sorted(per.items()))}")
    ls_files = [n for n in names if n.endswith("ls.txt")]
    if not all((TMP / Path(n).name).exists() for n in ls_files):
        with tarfile.open(TAR, "r:gz") as t:
            for m in t.getmembers():
                if m.name in ls_files:
                    (TMP / Path(m.name).name).write_bytes(t.extractfile(m).read())
        log(f"per-day solar longitudes extracted to tmp/marci/*ls.txt ({len(ls_files)} files)")
    if not DAYS.exists():
        log("no marci_days.json: write one from the listing above, then re-run")
        return
    days = json.loads(DAYS.read_text())
    TMP.mkdir(parents=True, exist_ok=True)
    OUT.mkdir(parents=True, exist_ok=True)
    want = {d["member"] for d in days}
    missing = want - set(names)
    if missing:
        sys.exit(f"not in tarball: {sorted(missing)}")
    with tarfile.open(TAR, "r:gz") as t:
        for m in t.getmembers():
            if m.name in want and not (TMP / Path(m.name).name).exists():
                (TMP / Path(m.name).name).write_bytes(t.extractfile(m).read())
    for d in days:
        png = TMP / Path(d["member"]).name
        pm = OUT / f"{d['t']}.pmtiles"
        if pm.exists():
            continue
        # Global simple-cylindrical 0.1° map, 3600 x 1801 (rows centred on 90N ... 90S): georeference, then the
        # usual Mars lon/lat -> Mercator warp. Black (0,0,0) = no daylight coverage -> transparent.
        src = TMP / f"{d['t']}_src.tif"
        sh(f"gdal_translate -q -of GTiff -a_srs '+proj=longlat +R=3396190 +no_defs' -a_ullr -180 90.05 180 -90.05 "
           f"-a_nodata 0 \"${{GTIFF_CO[@]}}\" '{png}' '{src}'")
        sh(f"to_merc '{src}' '{TMP}/{d['t']}_merc.tif' -r bilinear -srcnodata '0 0 0' -dstalpha")
        (Path("/work/tmp") / "atmo" / "marci").mkdir(parents=True, exist_ok=True)
        sh(f"image_tiles '{TMP}/{d['t']}_merc.tif' 'atmo/marci/{d['t']}' '2 4 8 16 32'")
        log(f"  {pm.name}: {pm.stat().st_size / 1e6:.1f} MB")
    upsert_layers([{
        "id": "marci-weather", "title": "Daily weather photo (MRO MARCI)", "group": "Atmosphere", "kind": "raster-tiles",
        "missions": ["mro"],
        "source": {"url": "${TILES}/atmo/marci/{t}.pmtiles", "format": "pmtiles"},
        "time": {"dimension": "date", "values": [{"t": d["t"], "ls": d["ls"], "label": d["label"]} for d in days], "default": days[0]["ls"]},
        "legend": {"unit": "", "colormap": "", "min": 0, "max": 0,
                   "labels": [{"value": 0, "label": "true-colour photo: tan haze = dust, white = clouds/ice"}]},
        "opacity": 0.85, "minzoom": 0, "maxzoom": 7,
        "attribution": "MARCI daily global maps: NASA/JPL-Caltech/MSSS; Wang & Gonzalez Abad (2021), Harvard Dataverse doi:10.7910/DVN/U3766S (CC0)",
        "info": "A photo-mosaic of the whole planet taken over one day by MRO's weather camera: you can see dust storms, clouds and the polar caps. Shows the day nearest the chosen season.",
        "confidence": "High", "confidence_reason": "Direct images, about 6 km per pixel; gaps where the camera saw no daylight.",
    }])
    log("registry updated")


if __name__ == "__main__":
    main()
