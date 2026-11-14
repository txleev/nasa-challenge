---
name: mars-geo
description: Mars CRS strings, radius, metres-per-degree, rasterio snippets (clip, reproject, slope, colourise to PNG) and AOI format. Use for any raster/vector geoprocessing.
---
# Mars geo
- Radius R = 3,396,190 m. Geographic CRS: `IAU_2015:49900` or `+proj=longlat +R=3396190 +no_defs`. NEVER EPSG:4326.
- Equirectangular (metres): `+proj=eqc +lat_ts=0 +lon_0=0 +R=3396190 +units=m +no_defs`.
- Longitude: USGS often 0-360 E; Trek/web -180..180. `lon = ((lon + 180) % 360) - 180`.
- Metres per degree: `m_lat = pi*R/180 ≈ 59,274 m`; `m_lon = m_lat * cos(radians(lat))`.

## AOI (`config/sites/<name>.yaml`)
```yaml
name: jezero
title: Jezero Crater
bbox: {lon_min: 77.0, lat_min: 18.0, lon_max: 78.0, lat_max: 19.0}   # -180..180
```

## Snippets
```python
import numpy as np, rasterio
from rasterio.windows import from_bounds
from rasterio.warp import reproject, Resampling, calculate_default_transform
MARS = "+proj=longlat +R=3396190 +no_defs"

# clip (shift bbox to 0-360 first if gdalinfo shows 0..360 extent)
with rasterio.open(src) as ds:
    win = from_bounds(lon_min, lat_min, lon_max, lat_max, ds.transform)
    arr = ds.read(1, window=win, masked=True); tr = ds.window_transform(win)

# reproject to one grid
t, w, h = calculate_default_transform(ds.crs, MARS, ds.width, ds.height, *ds.bounds)
dst = np.empty((h, w), "float32")
reproject(ds.read(1), dst, src_transform=ds.transform, src_crs=ds.crs,
          dst_transform=t, dst_crs=MARS, resampling=Resampling.bilinear)

# slope (deg) on a lon/lat grid
def slope_deg(z, tr, lat_c, R=3396190):
    m = np.pi * R / 180
    dx = abs(tr.a) * m * np.cos(np.radians(lat_c)); dy = abs(tr.e) * m
    gy, gx = np.gradient(z.astype("float64"), dy, dx)
    return np.degrees(np.arctan(np.hypot(gx, gy)))

# colourise to RGBA PNG (matplotlib/PIL only if installed — ask before adding)
from matplotlib import colormaps
from PIL import Image
def to_png(a, vmin, vmax, path, cmap="viridis"):
    n = np.clip((a - vmin) / (vmax - vmin), 0, 1)
    rgba = (colormaps[cmap](np.ma.filled(n, 0)) * 255).astype("uint8")
    rgba[..., 3] = np.where(np.ma.getmaskarray(a), 0, 200)
    Image.fromarray(rgba).save(path, optimize=True)
# Leaflet bounds = [[lat_min, lon_min], [lat_max, lon_max]] from the array's transform.
```
Inspect: `gdalinfo -stats file.tif | head -40`. Downsample so each PNG < 2 MB.
