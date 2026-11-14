"""Source 2: USGS Astrogeology (HiRISE DTM, MOLA elevation, SIM 3292 geologic map).

Phase 1 (done): HiRISE DTM window via /vsicurl -> pipeline/fetch_dem.py.
Phase 2 (this module): SIM 3292 geologic-unit database. The full ZIP is ~790 MB;
download once, then clip to the site bbox with geopandas and export GeoJSON.
"""
from __future__ import annotations

from pipeline.sources.base import DataSource


class USGSGeology(DataSource):
    name = "usgs"
    description = "USGS SIM 3292 global geologic map (790 MB, opt-in: use --only usgs)"
    default_enabled = False

    def fetch(self) -> dict:
        url = self.cfg["sources"]["geologic_map_zip"]
        dest = self.raw_dir / "sim3292_database.zip"
        # Large file: downloaded once, reused. Use a streamed download in production.
        self.get_bytes_cached(url, dest, timeout=900)
        return {"geologic_zip_mb": round(dest.stat().st_size / 1e6, 1)}

    def clip_to_site(self) -> None:
        """Phase 2 placeholder: clip SIM 3292 polygons to bbox -> sitepack GeoJSON.

        Needs geopandas + the unzipped geodatabase; not required for the demo's first cut.
        """
        raise NotImplementedError("geologic clip is phase 2 (needs geopandas)")
