"""Source: Jezero HiRISE DTM window (USGS). Wraps pipeline/fetch_dem.py.

Skips the ~5 min range-read when the window file already exists.
"""
from __future__ import annotations

from pipeline import fetch_dem
from pipeline.config_util import ROOT
from pipeline.sources.base import DataSource


class DEM(DataSource):
    name = "dem"
    description = "Jezero HiRISE DTM window (1 m native, 2 m working)"

    def fetch(self) -> dict:
        out = fetch_dem.OUT_DIR / "dem_window.tif"
        cached = out.exists() and out.stat().st_size > 0
        if not cached:
            fetch_dem.main()
        return {"cached": cached, "file": str(out.relative_to(ROOT))}
