"""Source 3: Curiosity's proposed path up Mount Sharp (benchmark route, hand-traced).

The NASA page only has an image (GIF), no data file. We trace ~15 points by hand
(Trek or geojson.io) into data/manual/curiosity_path.geojson and validate it here.
"""
from __future__ import annotations

import json

from pipeline.config_util import ROOT
from pipeline.sources.base import DataSource, SourceWarning

MANUAL = ROOT / "data" / "manual" / "curiosity_path.geojson"
SITEPACK = ROOT / "data" / "sitepack"


def validate_path(gj: dict) -> dict:
    """Check the hand-traced file is a single LineString in lon/lat with sane values."""
    feats = gj.get("features", [])
    if len(feats) != 1 or feats[0]["geometry"]["type"] != "LineString":
        raise ValueError("expected exactly one LineString feature")
    coords = feats[0]["geometry"]["coordinates"]
    if len(coords) < 2:
        raise ValueError("path needs at least 2 points")
    for lon, lat in coords:
        if not (-180 <= lon <= 360 and -90 <= lat <= 90):
            raise ValueError(f"out-of-range point {lon},{lat}")
    return {"points": len(coords)}


class CuriosityPath(DataSource):
    name = "curiosity_path"
    description = "Hand-traced Curiosity Mount Sharp route (benchmark)"

    def fetch(self) -> dict:
        # Nothing to download: the source is a manual trace. Validate and publish it.
        if not MANUAL.exists():
            raise SourceWarning(f"hand-traced path missing: data/manual/{MANUAL.name}")
        gj = json.loads(MANUAL.read_text())
        info = validate_path(gj)
        SITEPACK.mkdir(parents=True, exist_ok=True)
        (SITEPACK / "curiosity_path.geojson").write_text(json.dumps(gj))
        return info
