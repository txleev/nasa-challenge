"""Suit-mobility cost raster from derived terrain layers.

cost = 1.0 on flat easy ground, rising with slope and roughness.
Cells above the no-go slope or roughness limit are set to BLOCKED (1e6).
Output: data/sitepack/derived/cost.tif (float32), data/sitepack/derived/passable.tif (uint8)

Run: .venv/bin/python -m pipeline.costmap
"""
from __future__ import annotations

from pathlib import Path

import numpy as np
import rasterio

from pipeline.config_util import load_config

ROOT = Path(__file__).resolve().parent.parent
DERIVED = ROOT / "data" / "sitepack" / "derived"
BLOCKED = np.float32(1e6)


def build_cost(slope: np.ndarray, rough: np.ndarray, suit: dict) -> tuple[np.ndarray, np.ndarray]:
    soft = suit["max_walk_slope_deg"]
    hard = suit["no_go_slope_deg"]
    rough_max = suit["max_roughness_m"]

    # Slope term: 1 at flat, ~3x at the soft limit, grows quadratically beyond it
    s = np.clip(slope, 0, None)
    slope_term = 1.0 + 2.0 * (s / soft) ** 2
    # Roughness term: mild penalty up to the limit
    rough_term = 1.0 + 1.0 * np.clip(rough / rough_max, 0, None)
    cost = (slope_term * rough_term).astype(np.float32)

    blocked = (slope > hard) | (rough > rough_max * 2.0) | ~np.isfinite(slope)
    cost[blocked] = BLOCKED
    passable = (~blocked).astype(np.uint8)
    return cost, passable


def main() -> None:
    suit = load_config()["suit"]
    with rasterio.open(DERIVED / "slope_deg.tif") as s:
        slope = s.read(1)
        profile = s.profile.copy()
    with rasterio.open(DERIVED / "roughness_m.tif") as r:
        rough = r.read(1)

    cost, passable = build_cost(slope, rough, suit)

    prof = dict(profile, count=1, compress="deflate", tiled=True)
    with rasterio.open(DERIVED / "cost.tif", "w", **dict(prof, dtype="float32", nodata=None)) as dst:
        dst.write(cost, 1)
    with rasterio.open(DERIVED / "passable.tif", "w", **dict(prof, dtype="uint8", nodata=0)) as dst:
        dst.write(passable, 1)

    total = passable.size
    print(f"passable: {passable.sum()/total*100:.1f}% of {total} cells")
    print(f"cost p50={np.percentile(cost[passable==1],50):.2f} p90={np.percentile(cost[passable==1],90):.2f}")


if __name__ == "__main__":
    main()
