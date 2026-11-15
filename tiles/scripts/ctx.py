"""Murray Lab Global CTX Mosaic v01 (5 m/px) for regions.json only -> out/ctx-<id>.pmtiles (z7-14).

Also writes pipeline_web/public/data/regions.generated.json for the client (always, even if CTX fails).
Downloads one 4x4 deg tile at a time (Murray Lab asks for this) and skips files that exist.

Env:
  CTX_CA_BUNDLE  path to a CA bundle that includes the server's intermediate cert. murray-lab.caltech.edu
                 currently does not send its intermediate, so default TLS verification fails.
  CTX_PLAN_ONLY=1  list the tiles each region needs, write regions.generated.json, download nothing.
"""
import json, os, re, ssl, subprocess, sys, urllib.request, zipfile
from pathlib import Path

LIST_URL = "https://murray-lab.caltech.edu/CTX/V01/tiles/"
WORK = Path("/work")
RAW, TMP, OUT, WEB = WORK / "raw" / "ctx", WORK / "tmp", WORK / "out", WORK / "webdata"
CA = os.environ.get("CTX_CA_BUNDLE")
PLAN_ONLY = os.environ.get("CTX_PLAN_ONLY") == "1"
CELL = 4  # degrees
# File names encode the lower-left corner of the 4-degree cell, e.g. ..._E076_N16_... or ..._E-076_N-08_...
CELL_RE = re.compile(r"E(-?\d{1,3})_N(-?\d{1,2})")


def log(msg):
    print(f"[ctx] {msg}", file=sys.stderr, flush=True)


def listing():
    cache = RAW / "_listing.html"
    if not cache.exists():
        ctx = ssl.create_default_context(cafile=CA) if CA else ssl.create_default_context()
        with urllib.request.urlopen(LIST_URL, timeout=20, context=ctx) as r:
            cache.write_bytes(r.read())
    names = sorted(set(n.lstrip('./') for n in re.findall(r"href=[\"']([^\"']+\.zip)[\"']", cache.read_text(errors="ignore"))))
    log(f"listing: {len(names)} zip files, sample: {names[:1]}")
    return names


def cell_of(name):
    m = CELL_RE.search(name)
    if not m:
        return None
    lon, lat = int(m.group(1)), int(m.group(2))
    lon = lon - 360 if lon >= 180 else lon
    return lon, lat


def intersects(cell, bbox):
    lon, lat = cell
    w, s, e, n = bbox
    return lon < e and lon + CELL > w and lat < n and lat + CELL > s


def sh(cmd):
    subprocess.run(["bash", "-c", f"source /work/scripts/common.sh; {cmd}"], check=True)


def main():
    RAW.mkdir(parents=True, exist_ok=True)
    regions = json.loads((WORK / "regions.json").read_text())
    try:
        names = listing()
    except Exception as e:  # noqa: BLE001 - report and still write the region file
        log(f"cannot read tile listing ({e}). Set CTX_CA_BUNDLE (see README). Writing regions without CTX.")
        names = []

    generated = []
    for reg in regions:
        rid, bbox = reg["id"], reg["bbox"]
        need = [n for n in names if (c := cell_of(n)) and intersects(c, bbox)]
        log(f"{rid}: {len(need)} tiles")
        pm = OUT / f"ctx-{rid}.pmtiles"
        if need and not PLAN_ONLY and not pm.exists():
            tifs = []
            for n in need:
                z = RAW / Path(n).name
                curl_ca = f"--cacert {CA}" if CA else ""
                sh(f"CURL_EXTRA='{curl_ca}' download '{LIST_URL}{n}' '{z}'")
                with zipfile.ZipFile(z) as zf:
                    tif = [m for m in zf.namelist() if m.lower().endswith(".tif")][0]
                    dest = RAW / Path(tif).name
                    if not dest.exists():
                        zf.extract(tif, RAW / "_x")
                        (RAW / "_x" / tif).rename(dest)
                tifs.append(str(dest))
            vrt = TMP / f"ctx-{rid}.vrt"
            w, s, e, n_ = bbox
            sh(f"gdalbuildvrt -overwrite '{vrt}' {' '.join(tifs)}")
            # Clip to the region in Mars lon/lat during step 1; greyscale with alpha.
            # Regional: no global clip; snap to the z14 grid (9.55 m Earth-frame px) so tiles align.
            sh(f"MERC_CLIP=0 MERC_TR=9.554628535647032 to_merc '{vrt}' '{TMP}/ctx-{rid}_merc.tif' -te {w} {s} {e} {n_} -r bilinear -dstalpha")
            sh(f"image_tiles '{TMP}/ctx-{rid}_merc.tif' ctx-{rid} '2 4 8 16 32 64 128'")
        generated.append({
            "id": rid, "name": reg["name"], "bbox": bbox,
            "center": [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2],
            "imageryUrl": f"ctx-{rid}.pmtiles" if pm.exists() else None,
            "imageryMinZoom": 7, "imageryMaxZoom": 14,
            "demUrl": reg.get("demUrl"),
        })
    (WEB / "regions.generated.json").write_text(json.dumps(generated, indent=2) + "\n")
    log(f"wrote regions.generated.json ({len(generated)} regions)")


if __name__ == "__main__":
    main()
