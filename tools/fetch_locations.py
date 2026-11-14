"""Write web/src/data/gazetteer.json from the USGS Gazetteer of Planetary Nomenclature.

    .venv/bin/python -I tools/fetch_locations.py

Standard library only. The downloaded KMZ is cached in tools/cache/.
"""

import json
import re
import sys
import urllib.request
import zipfile
import xml.etree.ElementTree as ET
from datetime import date
from pathlib import Path

URL = "https://planetarynames.wr.usgs.gov/shp/MARS_nomenclature_center_pts.kmz"
KML_NS = "{http://www.opengis.net/kml/2.2}"
ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "tools" / "cache" / "MARS_nomenclature_center_pts.kmz"
OUT = ROOT / "web" / "src" / "data" / "gazetteer.json"

# App location id -> clean_name in the Gazetteer.
WANTED = {"olympus-mons": "Olympus Mons", "jezero": "Jezero", "gale": "Gale"}


def to_signed_lon(lon_east_360: float) -> float:
    """Planetocentric east longitude 0..360 to the app's -180..180. 180 stays 180."""
    lon = lon_east_360 % 360.0
    return lon - 360.0 if lon > 180.0 else lon


def parse_center_points(kml_text: str) -> list[dict]:
    rows = []
    for placemark in ET.fromstring(kml_text.encode("utf-8")).iter(f"{KML_NS}Placemark"):
        data = {d.get("name"): (d.text or "") for d in placemark.iter(f"{KML_NS}SimpleData")}
        link = re.search(r"/Feature/(\d+)", data.get("link", ""))
        rows.append(
            {
                "name": data["clean_name"],
                "lat": float(data["center_lat"]),
                "lonEast360": float(data["center_lon"]),
                "diameterKm": float(data["diameter"]),
                "type": data.get("type", ""),
                "featureId": int(link.group(1)) if link else None,
            }
        )
    return rows


def pick_features(features: list[dict], wanted: dict[str, str]) -> dict:
    picked = {}
    for location_id, name in wanted.items():
        matches = [f for f in features if f["name"] == name]
        if len(matches) != 1:
            raise ValueError(f"Gazetteer has {len(matches)} features named {name!r}, expected exactly 1")
        picked[location_id] = matches[0]
    return picked


def main() -> None:
    if not CACHE.exists():
        CACHE.parent.mkdir(parents=True, exist_ok=True)
        print(f"downloading {URL}", file=sys.stderr)
        with urllib.request.urlopen(URL, timeout=120) as response:
            CACHE.write_bytes(response.read())
    with zipfile.ZipFile(CACHE) as kmz:
        kml = next(n for n in kmz.namelist() if n.endswith(".kml"))
        features = parse_center_points(kmz.read(kml).decode("utf-8"))
    picked = pick_features(features, WANTED)
    out = {
        "source": URL,
        "fetchedOn": date.today().isoformat(),
        "features": {
            location_id: {
                "name": f["name"],
                "featureId": f["featureId"],
                "lat": round(f["lat"], 4),
                "lon": round(to_signed_lon(f["lonEast360"]), 4),
                "lonEast360": round(f["lonEast360"], 4),
            }
            for location_id, f in picked.items()
        },
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, indent=2) + "\n")
    print(f"wrote {OUT.relative_to(ROOT)}", file=sys.stderr)


if __name__ == "__main__":
    main()
