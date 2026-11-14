---
name: nasa-data-sources
description: Endpoints, params, field names, gotchas and credit lines for the 8 fixed NASA data sources. Use before writing or debugging any pipeline/sources/*.py or citing data.
---
# NASA data sources (fixed list — ask before adding)
General: timeout 20 s, max 2 retries, cache in `data/raw/<source>/`, print counts/keys/1 sample only. Normalise lon to -180..180.

## 1. Mars Trek WMTS (display tiles) — `trek.py`
`https://trek.nasa.gov/tiles/Mars/EQ/{Layer}/1.0.0/default/default028mm/{z}/{row}/{col}.{jpg|png}`
- Read `.../{Layer}/1.0.0/WMTSCapabilities.xml` for exact layer id, format, max zoom. Imagery = jpg, overlays often png — never guess.
- Equirectangular, lon -180..180; Leaflet needs a custom CRS/tile grid (row/col order, default028mm matrix set).
- Credit: "NASA/JPL-Caltech, Mars Trek (trek.nasa.gov)".

## 2. USGS Astrogeology — `usgs.py`, `dem.py`
- SIM 3292 global geologic map (Tanaka et al. 2014) shapefile: unit field e.g. `UnitSymbol`/`UnitDesc` (verify with `ogrinfo -so`).
- MOLA MEGDR global DEM (~463 m/px) + site HiRISE/CTX DEM/slope GeoTIFFs. Lon often 0-360 E → normalise.
- Huge files: download once, inspect with `gdalinfo`, clip early. Never read as text.
- Credit: "USGS Astrogeology Science Center; MOLA Science Team (NASA/GSFC); Tanaka et al. 2014, USGS SIM 3292".

## 3. Curiosity proposed path — `curiosity_path.py`
- Hand-digitised `data/processed/curiosity_path.geojson` (LineString, lon/lat -180..180). Benchmark only.
- Credit: "NASA/JPL-Caltech/Univ. of Arizona".

## 4. Perseverance raw images + traverse — `m2020_images.py`, `m2020_track.py`
- Images: `https://mars.nasa.gov/rss/api/?feed=raw_images&category=mars2020&feedtype=json&num=50&page=0&order=sol+desc`
  (+ `&extended=sol:{n}` filters). Fields (verify on probe): `images[].imageid, sol, camera.instrument,
  image_files.medium / full_res, extended.sitedrive, date_taken_utc`.
- Waypoints: `https://mars.nasa.gov/mmgis-maps/M20/Layers/json/M20_waypoints.json` (GeoJSON; props incl. site, drive, sol). Join images on site+drive.
- Traverse: `https://mars.nasa.gov/mmgis-maps/M20/Layers/json/M20_traverse.json` (LineString GeoJSON).
- Gotcha: CORS — feed/images may not be fetchable cross-origin from the browser; fetch in pipeline, show with plain `<img>` (no canvas).
- Credit: "NASA/JPL-Caltech (Mars 2020 raw images, MMGIS)".

## 5. Worldview / GIBS — `worldview.py` (Earth analog only, minimal)
- `https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/{Layer}/default/{date}/{TileMatrixSet}/{z}/{y}/{x}.{jpg|png}`. EPSG:4326 is correct HERE only (Earth).
- Credit: "NASA EOSDIS GIBS / Worldview".

## 6. CCMC DONKI — `donki.py` (implemented)
- `https://ccmc.gsfc.nasa.gov/DONKI-API/get/{CME|FLR|SEP|WSAEnlilSimulations}?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD`, no key.
- Mars signal: `impactList[].location == "Mars"`; arrival time in `impactList[].arrivalTime`.
- Gotcha: empty body / `[]` = no events, NOT an error. Output `data/processed/mars_space_weather.json` → `space_weather.json` contract.
- Credit: "CCMC DONKI (NASA GSFC Community Coordinated Modeling Center)".

## 7. RAD/REMS baseline — `environment.py`
- Constants in `data/processed/environment_baseline.json` (no API): surface dose rate, temperature ranges, pressure. Each value with unit + citation.
- Credit: "MSL RAD (Hassler et al. 2014, Science); MSL REMS (NASA/JPL-Caltech, CAB)".

## 8. Recent discoveries — curated `data/processed/discoveries.geojson`
- Hand-built from NASA Science / JPL Photojournal / HiRISE captions. Never invent entries or coordinates; TODO if unsure.
- Credit: per-feature `source_url`; "NASA/JPL-Caltech/University of Arizona (HiRISE)" where applicable.
