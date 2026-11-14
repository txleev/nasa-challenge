"""Write sitepack/manifest.json: the contract between pipeline and backend/planner/HUD.

Lists every layer, its file, units, CRS and the suit parameters used to build it,
plus the traverse/waypoint attribution. Run after the other steps:
  .venv/bin/python -m pipeline.manifest
"""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

import rasterio

from pipeline.config_util import load_config

ROOT = Path(__file__).resolve().parent.parent
SITEPACK = ROOT / "data" / "sitepack"


def layer_entry(path: Path, layer_id: str, title: str, units: str, kind: str) -> dict:
    with rasterio.open(path) as src:
        return {
            "id": layer_id,
            "title": title,
            "kind": kind,
            "file": str(path.relative_to(SITEPACK)),
            "units": units,
            "crs": src.crs.to_string() if src.crs else None,
            "width": src.width,
            "height": src.height,
            "res_m": abs(src.res[0]),
            "bounds_projected": list(src.bounds),
        }


def main() -> None:
    cfg = load_config()
    d = SITEPACK / "derived"
    layers = [
        layer_entry(d / "slope_deg.tif", "slope", "Slope", "deg", "raster"),
        layer_entry(d / "aspect_deg.tif", "aspect", "Aspect", "deg", "raster"),
        layer_entry(d / "roughness_m.tif", "roughness", "Roughness (6 m)", "m", "raster"),
        layer_entry(d / "hillshade.tif", "hillshade", "Hillshade", "0-255", "raster"),
        layer_entry(d / "cost.tif", "cost", "Suit mobility cost", "rel", "raster"),
        layer_entry(d / "passable.tif", "passable", "Passable mask", "bool", "raster"),
    ]
    manifest = {
        "site": cfg["site"]["name"],
        "body": cfg["site"]["body"],
        "bbox_deg": cfg["site"]["bbox"],
        "generated_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "suit": cfg["suit"],
        "layers": layers,
        "vectors": [
            {"id": "traverse", "title": "Perseverance traverse", "file": "traverse.geojson"},
            {"id": "waypoints", "title": "Waypoints in bbox", "file": "waypoints.json"},
        ],
        "sources": {
            "dem": cfg["site"]["dem"]["url"],
            "traverse": cfg["sources"]["m2020_traverse"],
            "waypoints": cfg["sources"]["m2020_waypoints"],
        },
        "attribution": "NASA/JPL-Caltech, USGS Astrogeology (HiRISE DTM), University of Arizona",
    }
    (SITEPACK / "manifest.json").write_text(json.dumps(manifest, indent=1))
    print(f"wrote {SITEPACK / 'manifest.json'} with {len(layers)} raster layers")


if __name__ == "__main__":
    main()
