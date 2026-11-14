"""Derive terrain layers from the DEM window: slope, aspect, roughness, hillshade.

Input : data/raw/dem/dem_window.tif (float32 metres, 2 m, equirectangular)
Output: data/sitepack/derived/{slope_deg,aspect_deg,roughness_m,hillshade}.tif

Run: .venv/bin/python -m pipeline.derive
"""
from __future__ import annotations

from pathlib import Path

import numpy as np
import rasterio
from scipy.ndimage import uniform_filter

from pipeline.config_util import load_config

ROOT = Path(__file__).resolve().parent.parent
DEM = ROOT / "data" / "raw" / "dem" / "dem_window.tif"
OUT = ROOT / "data" / "sitepack" / "derived"


def fill_nan(a: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    """Fill NaNs with the nearest valid value (for gradient stability) and return mask."""
    from scipy.ndimage import distance_transform_edt

    mask = np.isnan(a)
    if not mask.any():
        return a, mask
    idx = distance_transform_edt(mask, return_distances=False, return_indices=True)
    return a[tuple(idx)], mask


def slope_aspect(z: np.ndarray, res: float) -> tuple[np.ndarray, np.ndarray]:
    dz_dy, dz_dx = np.gradient(z, res)
    slope = np.degrees(np.arctan(np.hypot(dz_dx, dz_dy)))
    # Aspect: downslope direction, 0 = north, clockwise (compass convention)
    aspect = (np.degrees(np.arctan2(-dz_dx, dz_dy)) + 360.0) % 360.0
    return slope, aspect


def roughness(z: np.ndarray, win_px: int) -> np.ndarray:
    """RMS deviation from a local mean plane approximated by a box mean (metres)."""
    mean = uniform_filter(z, size=win_px, mode="nearest")
    mean2 = uniform_filter(z * z, size=win_px, mode="nearest")
    var = np.clip(mean2 - mean * mean, 0, None)
    return np.sqrt(var)


def hillshade(z: np.ndarray, res: float, azimuth=315.0, altitude=45.0) -> np.ndarray:
    dz_dy, dz_dx = np.gradient(z, res)
    slope = np.arctan(np.hypot(dz_dx, dz_dy))
    aspect = np.arctan2(-dz_dx, dz_dy)
    az = np.radians(360.0 - azimuth + 90.0)
    alt = np.radians(altitude)
    hs = np.sin(alt) * np.cos(slope) + np.cos(alt) * np.sin(slope) * np.cos(az - aspect)
    return np.clip(hs * 255.0, 0, 255).astype(np.uint8)


def write_tif(path: Path, arr: np.ndarray, profile: dict, dtype: str, nodata) -> None:
    prof = dict(profile)
    prof.update(dtype=dtype, count=1, nodata=nodata, compress="deflate", tiled=True)
    with rasterio.open(path, "w", **prof) as dst:
        dst.write(arr.astype(dtype), 1)


def main() -> None:
    cfg = load_config()
    res = cfg["site"]["dem"]["work_res_m"]
    rough_win_m = 6.0  # ~3 cells x 2 m; local bumpiness scale for rover/suit
    win_px = max(3, int(round(rough_win_m / res)) | 1)

    OUT.mkdir(parents=True, exist_ok=True)
    with rasterio.open(DEM) as src:
        z_raw = src.read(1).astype(np.float64)
        profile = src.profile.copy()

    z, nanmask = fill_nan(z_raw)
    slope, aspect = slope_aspect(z, res)
    rough = roughness(z, win_px)
    hs = hillshade(z, res)

    slope[nanmask] = np.nan
    aspect[nanmask] = np.nan
    rough[nanmask] = np.nan

    write_tif(OUT / "slope_deg.tif", slope, profile, "float32", np.nan)
    write_tif(OUT / "aspect_deg.tif", aspect, profile, "float32", np.nan)
    write_tif(OUT / "roughness_m.tif", rough, profile, "float32", np.nan)

    hs_profile = profile.copy()
    hs_profile.update(dtype="uint8", nodata=0)
    with rasterio.open(OUT / "hillshade.tif", "w", **{**hs_profile, "count": 1, "compress": "deflate"}) as dst:
        hs_out = hs.copy()
        hs_out[nanmask] = 0
        dst.write(hs_out, 1)

    valid = ~nanmask
    print(f"slope deg: p50={np.nanpercentile(slope,50):.1f} p90={np.nanpercentile(slope,90):.1f} "
          f"p99={np.nanpercentile(slope,99):.1f} max={np.nanmax(slope):.1f}")
    print(f"roughness m: p50={np.nanpercentile(rough,50):.3f} p90={np.nanpercentile(rough,90):.3f}")
    print(f"share of cells slope>20deg: {(slope[valid] > 20).mean()*100:.1f}%  "
          f">30deg: {(slope[valid] > 30).mean()*100:.1f}%")
    print(f"wrote derived layers to {OUT}")


if __name__ == "__main__":
    main()
