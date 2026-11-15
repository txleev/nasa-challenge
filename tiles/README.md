# Mars basemap tile pipeline

Turns open NASA / USGS / ESA rasters into static **PMTiles** for the MapLibre map in `pipeline_web/`.
Everything runs in the `mars-tiles` Docker image (GDAL 3.10 + numpy + pmtiles 1.31.2). You only need Docker and make on the host.

```
make -C tiles quickstart   # coarse prototype, no big downloads
make -C tiles labels       # nomenclature -> pipeline_web/public/data/nomenclature.geojson
make -C tiles dem viking   # full global layers
make -C tiles hrsc         # 50 m HRSC terrain per region (feeds dem/quickstart as z9-10 tiles)
make -C tiles hidtm        # 1 m HiRISE DTMs per focus box (feeds dem/quickstart as z11-15 tiles); rebuild the DEM after
make -C tiles ctx          # 5 m CTX for regions.json only (+ regions.generated.json)
make -C tiles hirise       # 25 cm HiRISE for each region's focus box (z13-18)
make -C tiles layers       # mission heatmaps: slope per region (50 m + 1 m detail), modelled radiation -> data/processed
make -C tiles all          # everything, in that order
```

Every step is idempotent: existing downloads and outputs are skipped. To rebuild one layer, delete `out/<name>.pmtiles` (and `tmp/<name>_merc.tif` if you need a new warp).
Downloads go to `data/raw/tiles/`, one file at a time, with resume. Outputs go to `tiles/out/`. Both are git-ignored.

## Level of detail (what you see at each zoom)
Flat Web Mercator only (no globe). High detail is built **only for the regions in `regions.json`** (Jezero, Gale).
Outside them the client caps zoom at 7 (`OUTSIDE_MAX_ZOOM`); when a region is in view it allows zoom 18.

| Zoom (Earth-frame) | Imagery | Elevation (hillshade + cursor readout; map is 2D only) |
|---|---|---|
| 0–6 (qs) / 0–8 (full) | Viking colour: 1.3 km quick-start, 232 m full (global) | MOLA–HRSC blend: 2 km qs z0–6, 200 m full z0–8 |
| 7–14 | CTX 5 m in regions (overviews from z7), tinted with Viking | HRSC 50 m in regions from global max + 1 to z10, 0.2 m height steps |
| 11–15 | (CTX, then HiRISE from 13) | **HiRISE DTMs 1 m** in each focus box (`make hidtm`), stacked on HRSC 50 m |
| 13–18 | HiRISE 25 cm in each region's focus box | HiRISE DTM, overzoomed past 15 |

All terrain sits in **one** `dem.pmtiles` because MapLibre allows a single terrain source. MapLibre would draw a missing
terrain tile at 0 m, so the client reads it through `marsdem://` (`pipeline_web/src/map/demProtocol.ts`), which builds any missing
tile from its nearest ancestor (decode to metres → bilinear → re-encode). Terrain is continuous everywhere.
Heights are relative to the MOLA areoid in every source. The HRSC DA4 and HMC-30 da5 products are areoid-referenced too.

## Terrain encoding (`scripts/demtiles.py`)
Terrain-RGB uses the Mapbox encoding in 512 px **lossless WebP** tiles. Each zoom is resampled from real elevations: average when shrinking, bilinear when enlarging. Heights are quantised to **1.6 m** steps globally and **0.2 m** inside regions (`--rq`), so 50 m slopes are not terraced.
Compared with rio-rgbify (0.1 m PNG, which resamples already-encoded values), the quick-start set went from 859 MB to 453 MB.

## Reprojection trick (all rasters)
1. `gdalwarp` → `+proj=longlat +R=3396190` (Mars degrees, −180…180)
2. `gdal_edit.py -a_srs EPSG:4326` (relabel only, no resampling)
3. `gdalwarp` → EPSG:3857, clipped to ±85.0511°

`PROJ_IGNORE_CELESTIAL_BODY=YES` is set in the image.

## Outputs, sizes and run times (measured / estimated)

| Target | Source | Output | Zooms | Size | Time | Disk while running |
|---|---|---|---|---|---|---|
| quickstart DEM | HRSC-MOLA blend via `/vsicurl` overviews, 2 km | `dem-qs.pmtiles` | 0–6 (512 px) | **453 MB** (measured) | ~6 min warp + ~3 min tiles (measured) | ~1 GB |
| quickstart Viking | Viking MDIM 2.1 via Trek WMTS, ~5 km | `viking-qs.pmtiles` | 0–4 | **2 MB** (measured) | ~1 min (measured) | <100 MB |
| labels | IAU nomenclature shapefile (5 MB) | `pipeline_web/public/data/nomenclature.geojson` | – | 484 KB, 2055 names (measured) | <1 min | small |
| hrsc | DLR HMC-30 window (Jezero), PDS DA4 strips (others, 13 MB to 320 MB each) | `tmp/hrsc-<id>_merc.tif` | 9–10 inside regions | ~1 GB of downloads | 5–20 min | ~3 GB |
| dem | 11.4 GB GeoTIFF + HRSC regions | `dem.pmtiles` | 0–8 global, 9–10 regions | est. 6–9 GB | est. 3–6 h | ~45 GB |
| hirise | 2 RED RDR JP2s per region (0.5–2.5 GB each) | `hirise-<id>.pmtiles` | 13–18 in focus box | est. 0.2–1 GB per region | est. 15–40 min per region | ~10 GB per region |
| viking | 12.7 GB GeoTIFF | `viking.pmtiles` | 0–8 | est. 2–4 GB | est. 2–4 h | ~40 GB |
| ctx | Murray Lab 4°×4° tiles (~0.5–2 GB each, zipped) | `ctx-<id>.pmtiles` | 9–14 | est. 0.3–3 GB per region | est. 0.5–3 h per region | ~20 GB per 4 tiles |

Plan for **≥150 GB free disk** to run `make all` with the starter regions.

## Gotchas
- **Terrain tiles are 512 px.** The client uses `tileSize: 512`. z8 is native for the 200 m DEM, and z10 for 50 m HRSC.
- **Regional rasters** use `MERC_CLIP=0` and `MERC_TR=<grid res>` in `to_merc`. Without them, step 3 would expand a region to the whole planet.
- **The Viking GeoTIFF has no overviews** and is uncompressed and strip-organised. A coarse `/vsicurl` read pulls hundreds of MB, so the quick-start reads the same mosaic through **Trek WMTS** instead.
- **Murray Lab TLS:** `murray-lab.caltech.edu` does not send its intermediate certificate. Build `tiles/certs/ctx-ca.pem` (git-ignored); the Makefile uses it automatically, and verification stays on.
  1. Fetch the intermediate from the AIA URL in the server certificate: `http://crt.sectigo.com/InCommonRSAOVSSLCA3.crt`, InCommon RSA OV SSL CA 3, issued by Sectigo Public Server Authentication Root R46.
  2. Check it with `openssl verify -untrusted inter.pem leaf.pem`.
  3. Append it to the system CA bundle.
- **CTX names** look like `MurrayLab_GlobalCTXMosaic_V01_E076_N16.zip`. The full listing has 3,960 tiles of 4°×4°.
- **The UCL Valles Marineris HRSC mosaic** (ESA PSA Guest Storage) needs an ESA login (HTTP 401), so Candor/Melas uses the 13 public PDS DA4 strips. If you have an account, download it and set `"hrsc": {"mosaic": "<local path or URL>"}`.
- **HRSC 50 m mosaics (DLR HMC-30)** exist only for MC-11, MC-13E and MC-20. Jezero is in MC-13E10 (67.5–78.75°E, 15–30°N). Gale (MC-23), Valles (MC-18) and Olympus (MC-9) use single-orbit strips.
- **Region bboxes** were checked against the gazetteer. Gale was widened to 139.2°E because its 154 km rim crosses 138.5°E.

- **HiRISE RDR JP2 georeferencing is misread by GDAL** (GeoJP2 box → `lat_0=15 lat_ts=0`, image lands ~4° E and 15° N of the truth). Always open the `.LBL` (PDS driver), which hirise.py does. DTEEC `.IMG` DTMs carry their own label and are fine.
- **HiRISE DTMs** (DTEEC, ~1 m, areoid heights, controlled to MOLA) match HRSC within metres: Jezero landing −2568 m (published −2569 m).

## Local serving
`npm --prefix web run tiles:serve` serves `tiles/out` on :8787 with Range + CORS. When `dem.pmtiles` or `viking.pmtiles` is missing, it serves the `-qs` file instead.

## Licences / credits
- Viking MDIM 2.1: NASA / JPL / USGS, public domain.
- HRSC-MOLA blend: MOLA CC0, HRSC **CC BY-SA 3.0 IGO**. The derived DEM tiles inherit share-alike.
- CTX mosaic: NASA/JPL/MSSS/The Murray Lab. Cite Dickson et al. (2024), *Earth and Space Science* 11(7), doi:10.1029/2024EA003555.
- Nomenclature: IAU / USGS, public domain.
- HRSC DTMs: ESA/DLR/FU Berlin. HMC-30: Gwinner et al. (2016). Level-4 DTMs via the NASA PDS Geosciences Node. Product search uses the PDS ODE REST API.
- HiRISE: NASA/JPL/University of Arizona.
- Label glyphs (`pipeline_web/public/fonts`): Noto Sans, SIL OFL, from protomaps/basemaps-assets.
