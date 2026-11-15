"""Bake a small global elevation grid for the orbit view: 1440 x 720 (0.25 degrees, about 15 km per pixel).

    .venv/bin/python -I tools/bake_global_elevation.py

Reads the HRSC-MOLA blended DEM through one of its built-in overviews (no full download) and writes
web/public/mars-elevation.bin.gz (gzip of little-endian uint16, rows north to south from 90 N, columns west to east from
180 W, horizontal delta encoding) and web/public/mars-elevation.json (size, height range, source).
"""

import gzip
import json
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))  # `python -I` leaves out the script folder; this repository's root is trusted code

from tools.bake_site import delta_encode, fill_missing, quantize_heights  # noqa: E402

URL = "https://asc-pds-services.s3.us-west-2.amazonaws.com/mosaic/Mars/HRSC_MOLA_Blend/Mars_HRSC_MOLA_BlendDEM_Global_200mp_v2.tif"
WIDTH, HEIGHT = 1440, 720
OUT = ROOT / "web" / "public"


def prepare_global(grid: np.ndarray, nodata: float | None) -> np.ndarray:
    """Float heights in metres with no-data cells filled, so they never become spikes."""
    out = grid.astype(np.float32)
    if nodata is not None:
        out[grid == nodata] = np.nan
    return fill_missing(out)


def main() -> None:
    import rasterio
    from rasterio.enums import Resampling

    with rasterio.open(URL) as ds:
        grid = ds.read(1, out_shape=(HEIGHT, WIDTH), resampling=Resampling.average)
        nodata = ds.nodata
    heights = prepare_global(grid, nodata)
    quantised, lo, hi = quantize_heights(heights)
    (OUT / "mars-elevation.bin.gz").write_bytes(gzip.compress(delta_encode(quantised).astype("<u2").tobytes(), 9))
    meta = {
        "width": WIDTH,
        "height": HEIGHT,
        "heightMinM": lo,
        "heightMaxM": hi,
        "encoding": "delta",
        "source": "HRSC-MOLA blended DEM, global, v2 (Mars_HRSC_MOLA_BlendDEM_Global_200mp_v2.tif, 200 m/px native, "
        "averaged to 0.25 degrees)",
        "attribution": "Elevation: HRSC-MOLA blended DEM (DLR / ESA / NASA MOLA team / USGS Astrogeology)",
    }
    (OUT / "mars-elevation.json").write_text(json.dumps(meta, indent=2) + "\n")
    size = (OUT / "mars-elevation.bin.gz").stat().st_size / 1e6
    print(f"wrote web/public/mars-elevation.bin.gz ({size:.2f} MB), heights {lo:.0f}..{hi:.0f} m", file=sys.stderr)


if __name__ == "__main__":
    main()
