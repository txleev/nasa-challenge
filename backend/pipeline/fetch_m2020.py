"""Fetch Perseverance traverse, waypoints and raw-image metadata for the site bbox.

Writes into data/raw/m2020/ (cached) and data/sitepack/ (filtered, app-ready GeoJSON).
Run: .venv/bin/python -m pipeline.fetch_m2020
"""
from __future__ import annotations

import json
from pathlib import Path

import requests
import yaml

ROOT = Path(__file__).resolve().parent.parent
CONFIG = yaml.safe_load((ROOT / "pipeline" / "config.yaml").read_text())
RAW = ROOT / "data" / "raw" / "m2020"
OUT = ROOT / "data" / "sitepack"
HEADERS = {"User-Agent": "martian-survival-map/0.1 (research prototype)"}


def cached_get_json(url: str, path: Path) -> dict:
    """Download once per URL. A sidecar `<file>.url` records which URL the cache came from."""
    sidecar = path.with_name(path.name + ".url")
    if path.exists() and sidecar.exists() and sidecar.read_text().strip() == url:
        return json.loads(path.read_text())
    path.parent.mkdir(parents=True, exist_ok=True)
    r = requests.get(url, headers=HEADERS, timeout=60)
    r.raise_for_status()
    data = r.json()
    path.write_text(json.dumps(data))
    sidecar.write_text(url)
    return data


def in_bbox(lat: float, lon: float) -> bool:
    b = CONFIG["site"]["bbox"]
    lon = ((lon + 180) % 360) - 180
    return b["lat_min"] <= lat <= b["lat_max"] and b["lon_min"] <= lon <= b["lon_max"]


def fetch_waypoints() -> list[dict]:
    raw = cached_get_json(CONFIG["sources"]["m2020_waypoints"], RAW / "waypoints.json")
    feats = raw["features"]
    # Keep waypoints whose position falls inside the bbox
    return [f for f in feats if in_bbox(f["properties"]["lat"], f["properties"]["lon"])]


def fetch_traverse() -> dict:
    raw = cached_get_json(CONFIG["sources"]["m2020_traverse"], RAW / "traverse.json")
    return raw


def build_waypoint_table(features: list[dict]) -> dict:
    """Flatten waypoint properties into the fields the planner/HUD need."""
    rows = []
    for f in features:
        p = f["properties"]
        rows.append(
            {
                "sol": p.get("sol"),
                "site": p.get("site"),
                "drive": p.get("drive"),
                "lat": p["lat"],
                "lon": ((p["lon"] + 180) % 360) - 180,
                "elev_geoid_m": p.get("elev_geoid"),
                "yaw_deg": p.get("yaw"),
                "roll_deg": p.get("roll"),
                "pitch_deg": p.get("pitch"),
                "tilt_deg": p.get("tilt"),
                "dist_m": p.get("dist_m"),
                "dist_total_m": p.get("dist_total_m"),
                "final": p.get("final") == "y",
                "note": p.get("Note"),
                "image_names": [i.get("name") for i in p.get("images", [])],
            }
        )
    return {"count": len(rows), "waypoints": rows}


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)

    wps = fetch_waypoints()
    table = build_waypoint_table(wps)
    (OUT / "waypoints.json").write_text(json.dumps(table, indent=1))
    print(f"waypoints in bbox: {table['count']}")

    traverse = fetch_traverse()
    print(f"traverse features: {len(traverse.get('features', []))}")
    (OUT / "traverse.geojson").write_text(json.dumps(traverse))


if __name__ == "__main__":
    main()
