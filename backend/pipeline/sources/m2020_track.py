"""Source: Perseverance traverse + waypoints in the site bbox (NASA JPL MMGIS).

Writes sitepack/waypoints.json and sitepack/traverse.geojson (see pipeline/fetch_m2020.py).
"""
from __future__ import annotations

import json

from pipeline import fetch_m2020 as m
from pipeline.config_util import ROOT
from pipeline.sources.base import DataSource

SITEPACK = ROOT / "data" / "sitepack"


class M2020Track(DataSource):
    name = "m2020_track"
    description = "Perseverance traverse (line) and waypoints (points) in the site bbox"

    def fetch(self) -> dict:
        SITEPACK.mkdir(parents=True, exist_ok=True)
        table = m.build_waypoint_table(m.fetch_waypoints())
        (SITEPACK / "waypoints.json").write_text(json.dumps(table, indent=1))

        traverse = m.fetch_traverse()
        (SITEPACK / "traverse.geojson").write_text(json.dumps(traverse))
        return {
            "waypoints_in_bbox": table["count"],
            "traverse_segments": len(traverse.get("features", [])),
        }
