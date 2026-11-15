"""MRO Mars Climate Sounder vertical profiles (temperature, dust, water-ice vs height) as clickable map points.

Source: MCS Level 2 DDR tables, PDS Atmospheres Node, https://atmos.nmsu.edu/PDS/data/MROM_2xxx/
(one PDS volume per month: MROM_2001 = 2006-09). Each 4-hour *_DDR.TAB holds ~370 retrievals: a 77-column header row
(starts "0,") followed by 105 level rows (15 columns: Pres, T, T_err, Dust, ..., H2Oice, ..., Alt, Lat, Lon).

Days: MCS_DAYS (default one clear day before and one during the 2018 global dust storm); every MCS_EVERY-th
good profile is kept so the map stays light.
Outputs (web/public/data/atmo/mcs/):
  points.geojson  Point per profile {id, name, date, utc, ls, ltst_h, dust_column}
  profiles.json   {id: {alt: [km], T: [K], dust: [km^-1], ice: [km^-1]}}, levels bottom -> top
"""
import os
import sys
from datetime import date
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from atmo_common import WEB, fetch_cached, hrefs, upsert_layers, write_json  # noqa: E402

BASE = "https://atmos.nmsu.edu/PDS/data"
RAW = Path("/work/raw/atmo/mcs")
OUT = WEB / "atmo" / "mcs"
DAYS = [d.strip() for d in os.environ.get("MCS_DAYS", "2018-05-15,2018-07-01").split(",") if d.strip()]
EVERY = int(os.environ.get("MCS_EVERY", "4"))
MIN_LEVELS = 15
NODATA = -9999.0


def log(m):
    print(f"[mcs] {m}", file=sys.stderr, flush=True)


def volume(d: date) -> str:
    return f"MROM_{2001 + (d.year - 2006) * 12 + (d.month - 9)}"


def val(s):
    s = s.strip().strip('"')
    try:
        v = float(s)
    except ValueError:
        return s
    return None if v == NODATA else v


def parse(path: Path):
    """Yield (header dict, levels list of dicts) per profile."""
    hcols = lcols = None
    head, levels = None, []
    for line in path.read_text(errors="replace").splitlines():
        if not line or line.startswith("#"):
            continue
        parts = line.split(",")
        if parts[0].strip() == "1":  # column-name rows: first = profile header, second = level columns
            names = [p.strip() for p in parts[1:]]
            if hcols is None:
                hcols = names
            else:
                lcols = names
            continue
        row = [val(p) for p in parts[1:]]
        if len(row) >= len(hcols) - 2 and len(row) > 30:
            if head is not None:
                yield head, levels
            head, levels = dict(zip(hcols, row)), []
        elif lcols and len(row) >= len(lcols):
            levels.append(dict(zip(lcols, row)))
    if head is not None:
        yield head, levels


def main():
    feats, profiles = [], {}
    for ds in DAYS:
        d = date.fromisoformat(ds)
        day_url = f"{BASE}/{volume(d)}/DATA/{d.year}/{d:%Y%m}/{d:%Y%m%d}/"
        tabs = sorted(h for h in hrefs(day_url) if h.endswith("_DDR.TAB"))
        log(f"{ds}: {len(tabs)} files in {volume(d)}")
        n_good = 0
        for t in tabs:
            path = fetch_cached(day_url + t, RAW / t, timeout=120)
            for head, levels in parse(path):
                lv = [l for l in levels if isinstance(l.get("T"), float) and isinstance(l.get("Alt"), float) and l["Alt"] >= 0]
                if len(lv) < MIN_LEVELS or not isinstance(head.get("Profile_lat"), float):
                    continue
                n_good += 1
                if n_good % EVERY:
                    continue
                lv.sort(key=lambda l: l["Alt"])
                pid = f"mcs-{t[:10]}-{len(feats)}"
                lon = ((head["Profile_lon"] + 180) % 360) - 180
                ltst = head.get("LTST")
                feats.append({"type": "Feature", "geometry": {"type": "Point", "coordinates": [round(lon, 3), round(head["Profile_lat"], 3)]},
                              "properties": {"id": pid, "name": f"MCS {head['Date']} {head['UTC'][:5]} UTC",
                                             "date": head["Date"], "utc": head["UTC"][:8], "ls": round(head["L_s"], 1),
                                             "ltst_h": round(ltst * 24, 1) if isinstance(ltst, float) else None,
                                             "dust_column": head.get("Dust_column")}})
                r2 = lambda k, n=3: [round(l[k], n) if isinstance(l.get(k), float) else None for l in lv]  # noqa: E731
                profiles[pid] = {"alt": r2("Alt", 1), "T": r2("T", 1), "dust": r2("Dust", 5), "ice": r2("H2Oice", 5)}
        log(f"  {n_good} good profiles, kept {sum(1 for f in feats if f['properties']['date'])} total so far")
    write_json(OUT / "points.geojson", {"type": "FeatureCollection", "features": feats})
    write_json(OUT / "profiles.json", profiles)
    log(f"wrote {len(feats)} profiles")
    upsert_layers([{
        "id": "mcs-profiles", "title": "Atmosphere profiles (MCS)", "group": "Atmosphere", "kind": "vector-points",
        "missions": ["mro"],
        "source": {"url": "data/atmo/mcs/points.geojson", "format": "geojson"},
        "style": {"color": "#7fcdbb", "radius": 3, "label": False},
        "chart": {"url": "data/atmo/mcs/profiles.json", "type": "profile",
                  "axis": {"key": "alt", "label": "Height above ground", "unit": "km"},
                  "series": [{"key": "T", "label": "Air temperature", "unit": "K"},
                             {"key": "dust", "label": "Dust haze (infrared opacity per km)", "unit": "km⁻¹"},
                             {"key": "ice", "label": "Water-ice cloud (infrared opacity per km)", "unit": "km⁻¹"}],
                  "subtitle": "{date} {utc} UTC · Ls {ls}° · {ltst_h} h local solar time"},
        "legend": {"unit": "", "colormap": "", "min": 0, "max": 0,
                   "labels": [{"value": 0, "label": "one sounding (click for temperature vs height)"}]},
        "opacity": 0.9, "minzoom": 0, "maxzoom": 18,
        "attribution": "Profiles: MRO Mars Climate Sounder (NASA/JPL-Caltech), Level 2 DDR, PDS Atmospheres Node",
        "info": "Each dot is one look sideways through the atmosphere by the Mars Climate Sounder. Click to see how temperature, "
                "dust and ice clouds change with height, which matters for entry, parachutes and landing.",
        "confidence": "High",
        "confidence_reason": f"Direct orbiter measurements; {len(feats)} soundings on {', '.join(DAYS)}, about 5 km vertical resolution.",
    }])


if __name__ == "__main__":
    main()
