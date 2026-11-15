"""MAVEN NGIMS upper-atmosphere passes (~150-500 km) as clickable map points with density-vs-altitude profiles.

Source: MAVEN NGIMS Level 2 neutral abundances (csn-abund), PDS Atmospheres Node,
https://atmos.nmsu.edu/PDS/data/PDS4/MAVEN/ngims_bundle/l2/YYYY/MM/  (one CSV per orbit;
columns t_utc, alt [km], lst [h], long [deg E 0-360], lat, sza, species, abundance [cm^-3], quality).
We take the inbound leg (quality I*), bin to ALT_STEP km, and put the point at periapsis (lowest altitude).

NGIMS_MONTHS (default: May-Aug 2018, around the global dust storm), every NGIMS_EVERY-th orbit file.
Outputs pipeline_web/public/data/atmo/ngims/points.geojson + profiles.json {id: {alt, CO2, O, N2, Ar}} (cm^-3).
"""
import csv
import io
import os
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from atmo_common import WEB, fetch_cached, hrefs, upsert_layers, write_json  # noqa: E402

BASE = "https://atmos.nmsu.edu/PDS/data/PDS4/MAVEN/ngims_bundle/l2/"
RAW = Path("/work/raw/atmo/ngims")
OUT = WEB / "atmo" / "ngims"
MONTHS = [m.strip() for m in os.environ.get("NGIMS_MONTHS", "2018/05,2018/06,2018/07,2018/08").split(",") if m.strip()]
EVERY = int(os.environ.get("NGIMS_EVERY", "20"))
ALT_STEP = 5.0
SPECIES = ["CO2", "O", "N2", "Ar"]


def log(m):
    print(f"[ngims] {m}", file=sys.stderr, flush=True)


def profile(path: Path):
    rows = list(csv.DictReader(io.StringIO(path.read_text(errors="replace"))))
    inbound = [r for r in rows if r["quality"].startswith("I")]
    if not inbound:
        return None
    peri = min(inbound, key=lambda r: float(r["alt"]))
    bins = defaultdict(lambda: defaultdict(list))
    for r in inbound:
        if r["species"] in SPECIES and float(r["abundance"]) > 0:
            bins[round(float(r["alt"]) / ALT_STEP) * ALT_STEP][r["species"]].append(float(r["abundance"]))
    alts = sorted(bins)
    if len(alts) < 5:
        return None
    rec = {"alt": alts}
    for s in SPECIES:
        rec[s] = [float(f"{sum(bins[a][s]) / len(bins[a][s]):.3g}") if bins[a][s] else None for a in alts]
    lon = ((float(peri["long"]) + 180) % 360) - 180
    props = {"utc": peri["t_utc"], "orbit": int(peri["orbit"]), "peri_alt_km": round(float(peri["alt"]), 1),
             "lst_h": round(float(peri["lst"]), 1), "sza": round(float(peri["sza"]))}
    return (lon, float(peri["lat"])), props, rec


def main():
    feats, profiles = [], {}
    for ym in MONTHS:
        files = sorted(h for h in hrefs(BASE + ym + "/") if "csn-abund" in h and h.endswith(".csv"))
        pick = files[::EVERY]
        log(f"{ym}: {len(files)} orbits, using {len(pick)}")
        for f in pick:
            try:
                res = profile(fetch_cached(BASE + ym + "/" + f, RAW / f, timeout=120))
            except Exception as e:  # noqa: BLE001  one bad orbit must not lose the rest
                log(f"  skip {f}: {e}")
                continue
            if not res:
                continue
            (lon, lat), props, rec = res
            pid = f"ngims-{props['orbit']}"
            props.update(id=pid, name=f"MAVEN orbit {props['orbit']}", date=props["utc"][:10])
            feats.append({"type": "Feature", "geometry": {"type": "Point", "coordinates": [round(lon, 3), round(lat, 3)]},
                          "properties": props})
            profiles[pid] = rec
    write_json(OUT / "points.geojson", {"type": "FeatureCollection", "features": feats})
    write_json(OUT / "profiles.json", profiles)
    log(f"wrote {len(feats)} passes")
    upsert_layers([{
        "id": "maven-ngims", "title": "Upper atmosphere passes (MAVEN)", "group": "Atmosphere", "kind": "vector-points",
        "missions": ["maven"],
        "source": {"url": "data/atmo/ngims/points.geojson", "format": "geojson"},
        "style": {"color": "#c994c7", "radius": 5, "label": False},
        "chart": {"url": "data/atmo/ngims/profiles.json", "type": "profile",
                  "axis": {"key": "alt", "label": "Altitude", "unit": "km"},
                  "series": [{"key": "CO2", "label": "Carbon dioxide", "unit": "molecules/cm³", "scale": "log"},
                             {"key": "O", "label": "Atomic oxygen", "unit": "molecules/cm³", "scale": "log"},
                             {"key": "N2", "label": "Nitrogen", "unit": "molecules/cm³", "scale": "log"}],
                  "subtitle": "{utc} UTC · lowest point {peri_alt_km} km · {lst_h} h local time"},
        "legend": {"unit": "", "colormap": "", "min": 0, "max": 0,
                   "labels": [{"value": 0, "label": "lowest point of one MAVEN orbit (click for gas vs altitude)"}]},
        "opacity": 0.9, "minzoom": 0, "maxzoom": 18,
        "attribution": "Upper atmosphere: MAVEN NGIMS (NASA GSFC), Level 2 neutral densities, PDS Atmospheres Node",
        "info": "Where MAVEN dipped lowest into the thin upper air (about 150-200 km). Click to see how gas thins out with "
                "height; this drag sets aerobraking and orbit-lifetime limits for spacecraft that support a crew.",
        "confidence": "High",
        "confidence_reason": f"Direct in-situ measurements; {len(feats)} orbits in {', '.join(MONTHS)}. Says nothing about the air near the ground.",
    }])


if __name__ == "__main__":
    main()
