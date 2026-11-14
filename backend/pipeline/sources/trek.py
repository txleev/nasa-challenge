"""Source 1: NASA Trek WMTS map tiles (display only, not for calculations).

Tiles are pictures, so this module only (a) reads WMTSCapabilities.xml to confirm
layer names, format and zoom levels, and (b) builds tile URLs. Real numbers come
from HiRISE/MOLA GeoTIFFs in other sources.
"""
from __future__ import annotations

import xml.etree.ElementTree as ET

from pipeline.sources.base import DataSource


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


class TrekWMTS(DataSource):
    name = "trek"
    description = "NASA Trek WMTS tiles (Viking color, MOLA shade/DEM picture)"

    def capabilities_url(self, layer: str) -> str:
        base = self.cfg["sources"]["trek_wmts_base"]
        return f"{base}/{layer}/1.0.0/WMTSCapabilities.xml"

    def tile_url(self, layer_key: str, z: int, row: int, col: int) -> str:
        spec = self.cfg["trek_layers"][layer_key]
        base = self.cfg["sources"]["trek_wmts_base"]
        return f"{base}/{spec['name']}/1.0.0//default/default028mm/{z}/{row}/{col}.{spec['ext']}"

    def layer_info(self, layer_key: str) -> dict:
        """Parse capabilities: format, tile matrix count, and the resource template."""
        spec = self.cfg["trek_layers"][layer_key]
        xml_text = self.session.get(self.capabilities_url(spec["name"]), timeout=60)
        xml_text.raise_for_status()
        root = ET.fromstring(xml_text.content)

        formats = [e.text for e in root.iter() if _local(e.tag) == "Format"]
        matrices = [e for e in root.iter() if _local(e.tag) == "TileMatrix"]
        template = next(
            (e.get("template") for e in root.iter() if _local(e.tag) == "ResourceURL"), None
        )
        return {
            "layer": spec["name"],
            "formats": sorted(set(formats)),
            "zoom_levels": len(matrices),
            "template": template,
        }

    def fetch(self) -> dict:
        info = {k: self.layer_info(k) for k in self.cfg["trek_layers"]}
        self.save_json("layers.json", info)
        return {"layers": len(info)}
