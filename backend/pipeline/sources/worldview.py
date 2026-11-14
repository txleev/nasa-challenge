"""Source 5: NASA Worldview / GIBS (Earth imagery, minimal use).

Only for an Earth comparison and interface inspiration. The frontend loads GIBS WMTS
tiles directly; the pipeline only records the capabilities for reference.
"""
from __future__ import annotations

from pipeline.sources.base import DataSource


class Worldview(DataSource):
    name = "worldview"
    description = "NASA GIBS Earth imagery (comparison only)"

    def capabilities_url(self) -> str:
        return f"{self.cfg['sources']['gibs_wmts_base']}/wmts.cgi?SERVICE=WMTS&request=GetCapabilities"

    def fetch(self) -> dict:
        r = self.session.get(self.capabilities_url(), timeout=120)
        r.raise_for_status()
        path = self.raw_dir / "gibs_capabilities.xml"
        path.write_bytes(r.content)
        return {"capabilities_mb": round(len(r.content) / 1e6, 1)}
