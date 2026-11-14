"""Source 4: Perseverance raw-image feed, joined to rover positions (source 3).

Image feed has site + drive but no coordinates. Waypoints (M20_waypoints.json) have
site, drive, sol and lon/lat/yaw. Join on (site, drive); fall back to nearest sol.
Output: data/sitepack/images.json (index used by backend /images and the planner).
"""
from __future__ import annotations

import json

from pipeline.config_util import ROOT
from pipeline.sources.base import DataSource

SITEPACK = ROOT / "data" / "sitepack"


def normalize_image(i: dict) -> dict:
    """Flatten one raw-images feed record to the fields we use."""
    ext = i.get("extended", {}) or {}
    files = i.get("image_files", {}) or {}
    cam = i.get("camera", {}) or {}
    return {
        "imageid": i.get("imageid"),
        "sol": i.get("sol"),
        "site": _int(i.get("site")),
        "drive": _int(i.get("drive")),
        "camera": cam.get("instrument"),
        "mast_az_deg": _float(ext.get("mastAz")),
        "mast_el_deg": _float(ext.get("mastEl")),
        "url_small": files.get("small"),
        "url_large": files.get("large"),
        "url_full": files.get("full_res"),
        "date_utc": i.get("date_taken_utc"),
        "link": i.get("link"),
        "credit": i.get("credit"),
    }


def _int(v):
    try:
        return int(v)
    except (TypeError, ValueError):
        return None


def _float(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def join_to_waypoints(images: list[dict], waypoints: list[dict]) -> list[dict]:
    """Attach lat/lon/yaw from waypoints: exact (site, drive), else nearest sol."""
    by_site_drive = {(w["site"], w["drive"]): w for w in waypoints}
    out = []
    for img in images:
        wp = by_site_drive.get((img["site"], img["drive"]))
        method = "site_drive"
        if wp is None and waypoints and img["sol"] is not None:
            wp = min(waypoints, key=lambda w: abs(w["sol"] - img["sol"]))
            method = "nearest_sol"
        rec = dict(img)
        rec["join"] = method if wp else None
        if wp:
            rec.update(lat=wp["lat"], lon=wp["lon"], yaw_deg=wp.get("yaw"))
            # Compass view direction = rover heading + mast azimuth
            if img["mast_az_deg"] is not None and wp.get("yaw") is not None:
                rec["view_dir_deg"] = (wp["yaw"] + img["mast_az_deg"]) % 360
        out.append(rec)
    return out


class M2020Images(DataSource):
    name = "m2020_images"
    description = "Perseverance raw images + waypoint join"

    def fetch(self) -> dict:
        base = self.cfg["sources"]["raw_images_api"]
        feed = self.get_json(
            base,
            params={"num": 200, "order": "sol desc", "extended": "sample_type::full"},
        )
        images = [normalize_image(i) for i in feed.get("images", [])]
        self.save_json("images_raw_feed.json", feed)

        wp_raw = self.get_json(self.cfg["sources"]["m2020_waypoints"])
        waypoints = [
            {
                "site": _int(f["properties"].get("site")),
                "drive": _int(f["properties"].get("drive")),
                "sol": f["properties"].get("sol"),
                "lat": f["properties"]["lat"],
                "lon": ((f["properties"]["lon"] + 180) % 360) - 180,
                "yaw": f["properties"].get("yaw"),
            }
            for f in wp_raw["features"]
        ]
        joined = join_to_waypoints(images, waypoints)
        matched = sum(1 for r in joined if r.get("join"))

        SITEPACK.mkdir(parents=True, exist_ok=True)
        (SITEPACK / "images.json").write_text(json.dumps(joined, indent=1))
        return {"images": len(joined), "geolocated": matched}
