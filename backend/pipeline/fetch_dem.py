"""Read the Jezero HiRISE DTM (1 m, equirectangular, Mars sphere) for the site bbox.

Uses GDAL HTTP range reads (/vsicurl) so only the bbox window is downloaded,
not the 1.8 GB source file. Output: data/raw/dem/dem_window.tif (float32, metres,
MOLA-referenced), resampled to config dem.work_res_m.

Run: .venv/bin/python -m pipeline.fetch_dem
"""
from __future__ import annotations

import math
from pathlib import Path

import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.transform import from_origin
from rasterio.windows import from_bounds

from pipeline.config_util import load_config

ROOT = Path(__file__).resolve().parent.parent
OUT_DIR = ROOT / "data" / "raw" / "dem"


def lonlat_to_eqc(lon: float, lat: float, radius: float) -> tuple[float, float]:
    """Equidistant cylindrical (lat_ts=0, lon_0=0) on a sphere of given radius."""
    return radius * math.radians(lon), radius * math.radians(lat)


def main() -> None:
    cfg = load_config()
    dem = cfg["site"]["dem"]
    b = cfg["site"]["bbox"]
    R = dem["mars_radius_m"]

    x0, y0 = lonlat_to_eqc(b["lon_min"], b["lat_min"], R)
    x1, y1 = lonlat_to_eqc(b["lon_max"], b["lat_max"], R)

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    out_path = OUT_DIR / "dem_window.tif"

    with rasterio.open(f"/vsicurl/{dem['url']}") as src:
        win = from_bounds(x0, y0, x1, y1, transform=src.transform)
        win = win.round_offsets().round_lengths()
        native_w, native_h = int(win.width), int(win.height)

        scale = 1.0 / dem["work_res_m"]  # 1 m source -> work_res_m
        out_w = max(1, round(native_w * scale))
        out_h = max(1, round(native_h * scale))

        data = src.read(
            1,
            window=win,
            out_shape=(out_h, out_w),
            resampling=Resampling.average,
            masked=False,
        ).astype(np.float32)

        nodata = src.nodata
        if nodata is not None:
            data[data == np.float32(nodata)] = np.nan

        # Transform for the output window at work resolution
        win_transform = src.window_transform(win)
        res_x = win_transform.a * native_w / out_w
        res_y = win_transform.e * native_h / out_h
        transform = from_origin(
            win_transform.c, win_transform.f, abs(res_x), abs(res_y)
        )

        profile = {
            "driver": "GTiff",
            "dtype": "float32",
            "count": 1,
            "height": out_h,
            "width": out_w,
            "crs": src.crs,
            "transform": transform,
            "nodata": np.nan,
            "compress": "deflate",
            "tiled": True,
        }
        with rasterio.open(out_path, "w", **profile) as dst:
            dst.write(data, 1)

    valid = np.isfinite(data)
    print(f"wrote {out_path}")
    print(f"shape={out_h}x{out_w} res={abs(res_x):.2f} m  "
          f"elev min={np.nanmin(data):.1f} max={np.nanmax(data):.1f} m  "
          f"valid={valid.mean()*100:.1f}%")


if __name__ == "__main__":
    main()
