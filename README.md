# Martian Survival Map — data pipeline

Data pipeline for the NASA Space Apps 2026 challenge "Interplanetary Survival Guide: Martian Map".
Builds a **site pack** for Jezero crater (Perseverance traverse area) that the planner and helmet HUD will read.

## Run

```bash
python3 -m venv .venv && .venv/bin/pip install numpy scipy rasterio shapely scikit-image pyyaml requests pyproj
.venv/bin/python -m pipeline.fetch_m2020   # traverse + waypoints (JSON/GeoJSON)
.venv/bin/python -m pipeline.fetch_dem     # HiRISE DTM window via HTTP range reads (~5 min)
.venv/bin/python -m pipeline.derive        # slope, aspect, roughness, hillshade
.venv/bin/python -m pipeline.costmap       # suit mobility cost + passable mask
.venv/bin/python -m pipeline.manifest      # data/sitepack/manifest.json
```

Settings (bbox, suit limits, DEM source) live in `pipeline/config.yaml`.

## Data sources

| Layer | Source |
|---|---|
| Elevation (1 m native, 2 m working) | USGS Astrogeology, Mars 2020 TRN HiRISE DTM (`JEZ_hirise_soc_006_DTM_MOLAtopography_DeltaGeoid_1m`) |
| Traverse & waypoints | NASA JPL MMGIS M20 layers (`M20_traverse.json`, `M20_waypoints_current.json`) |

Planned, not yet in the pipeline: MEDA weather (PDS Atmospheres), MSL RAD radiation (PDS), DONKI space weather, raw-image POV metadata (`mars.nasa.gov/rss/api/?feed=raw_images&category=mars2020`).

## Validation so far

- Slope along the real traverse (32,780 DEM-valid points): 97.2% ≤ 20°, 99.9% ≤ 30°.
- Roughness (6 m window) along the traverse: 95th percentile ≈ 0.5 m. The `max_roughness_m` limit is set from this.
- Passable mask on DEM-valid traverse points: 99.93%.
- **Caveat:** these thresholds were partly calibrated on the same traverse, so this is a consistency check, not an independent validation.
- 3,881 of 36,661 traverse points (≈10.6%) fall on DTM nodata at the window edge. Not yet resolved.

## Attribution

NASA/JPL-Caltech, USGS Astrogeology Science Center (HiRISE DTM), University of Arizona.


# Data Sources proposal

1. NASA Mars Trek (main data source)

Data: Global map layers you can show and switch between:

Viking color imagery
THEMIS day infrared, 100 m/px (Mars Odyssey)
MOLA elevation, 463 m/px (Mars Global Surveyor)
High-resolution CTX and HiRISE mosaics where they exist

Check the Layers panel for extra layers too: thermal inertia, night IR, dust, craters.

Retrieval: WMTS map tiles, loaded straight into Leaflet, OpenLayers or Cesium.

URL pattern: https://trek.nasa.gov/tiles/Mars/EQ/{Layer}/1.0.0/default/default028mm/{z}/{row}/{col}.jpg
Example: https://trek.nasa.gov/tiles/Mars/EQ/Viking_MDIM21_ClrMosaic_global_232m/1.0.0/default/default028mm/1/0/0.jpg
Each layer has a WMTSCapabilities.xml file. Read it for the exact layer name, file format (.png or .jpg) and zoom levels.
Tiles are pictures, not numbers. For calculations, use the GeoTIFF download in the Trek interface for your site, or source 2.
2. USGS Astrogeology interactive maps

Data:

Global geologic map (SIM 3292): rock units across all of Mars. For you, unit type tells you what the ground is like and what science is there.
Elevation and slope at studied sites: detailed elevation models and slope rasters.
MOLA global elevation: as real elevation values (GeoTIFF), for slope and radiation calculations.

Retrieval:

Geologic map: download the database ZIP (790 MB) from the SIM 3292 page once. Clip it to your site in Python (geopandas) and export GeoJSON for the frontend.
Elevation and slope: GeoTIFF downloads from the map pages. Clip with rasterio or GDAL, then compute slope with numpy.
The ArcGIS hub maps can also be shown live as ArcGIS map layers.
3. Curiosity’s path up Mount Sharp

Data: An animated map of a route NASA planned, built from HiRISE, CTX, CRISM and HRSC orbital data. Your benchmark route.

Retrieval: It’s only an image (GIF), with no data file. Trace the route by hand in Trek or geojson.io (about 15 points) and save it as curiosity_path.geojson. Then compare it with what your planner produces for the same area.

4. Perseverance raw images

Data: Photos from the rover’s cameras on the ground at Jezero, with sol (Mars day), camera, date and image link. You’ll use them to show “what this terrain type looks like from the ground.”

Retrieval: The unofficial JSON feed behind the page:
https://mars.nasa.gov/rss/api/?feed=raw_images&category=mars2020&feedtype=json&num=50&order=sol+desc

Pick about 5–10 photos per terrain type (sand, bedrock, rocky ground, slopes) and save them as a small terrain_gallery.json.
Calling the feed from the browser may fail (CORS), so fetch it in your backend or a build script.
5. NASA Worldview

Data: Earth satellite imagery. Use it for an Earth comparison of your site and as interface inspiration.

Retrieval: Worldview’s imagery comes through GIBS WMTS tiles from https://gibs.earthdata.nasa.gov/wmts/epsg4326/best/, loaded into the same map library. Or just screenshots for the presentation. Keep this minimal.

6. NASA DONKI (added: space weather)

Data: Solar flares, coronal mass ejections and solar particle events, with timestamps. Your “is it safe to go out today” input.

Retrieval: REST API at https://api.nasa.gov/DONKI/ (endpoints CME, FLR, SEP) with startDate/endDate parameters. Use DEMO_KEY to start and get a free key at api.nasa.gov, since DEMO_KEY has a low request limit.

7. Curiosity RAD + REMS published values (added: radiation and weather)

Data: Typical surface radiation dose and temperature and pressure ranges by season, measured on the ground at Gale crater.

Retrieval: No API. Put a small constants file (environment_baseline.json) together from NASA/JPL publications, then adjust per site:

Radiation: lower ground means more air overhead and less dose, so use MOLA elevation from source 2.
Temperature: adjust by latitude and season.
Data flow

The backend (Python, run once per site) puts sources 2, 4 and 7 on one grid (rasterio). It computes slope, ground type and a hazard score, plus the challenges and gear list, and outputs GeoJSON and JSON. The frontend loads 1 and 5 as map tiles, calls 6 live, and shows 3 and 4 as overlays and photos.

## RAW IMAGEs REMARK
The image feed has no latitude/longitude, but each image includes the rover’s site and drive numbers. NASA publishes a separate rover-position file with those same numbers plus coordinates, so you join the two.

1. The image feed has site and drive

The JSON behind the raw-images page has more metadata than what’s shown on the page. Emily Lakdawalla’s guide to the feed lists site and drive as values that are constant for all images with the same site and drive counter values, which effectively identifies the rover’s stop. They’re also in the filename: Site location count from the RMC where the data were acquired and Drive count (position within a Site location). 
patreon
wustl

2. NASA’s waypoint file has the coordinates

The “Where is Perseverance” map is built from public GeoJSON files on the same mars.nasa.gov site, so it’s still a NASA source:

https://mars.nasa.gov/mmgis-maps/M20/Layers/json/M20_waypoints.json
https://mars.nasa.gov/mmgis-maps/M20/Layers/json/M20_traverse.json

Each waypoint has site, drive, sol, easting, northing, elev_geoid, … lon, lat, roll, pitch, yaw. The traverse file gives you Perseverance’s actual driven path as a line, which is a second real benchmark route alongside the Curiosity one. 
github

3. Join them
python
import requests, pandas as pd
wp = requests.get("https://mars.nasa.gov/mmgis-maps/M20/Layers/json/M20_waypoints.json").json()
pos = pd.DataFrame([f["properties"] for f in wp["features"]])[["site","drive","sol","lon","lat","elev_geoid"]]

imgs = requests.get("https://mars.nasa.gov/rss/api/?feed=raw_images&category=mars2020&feedtype=json&num=100&order=sol+desc&extended=sample_type::full").json()["images"]
df = pd.DataFrame([{
    "url": i["image_files"]["large"], "sol": i["sol"], "camera": i["camera"]["instrument"],
    "site": int(i["site"]), "drive": int(i["drive"]),
    "mastAz": i["extended"].get("mastAz"), "mastEl": i["extended"].get("mastEl")}
    for i in imgs])

geo = df.merge(pos, on=["site","drive"], how="left")
# fallback for missing matches: join on sol to the nearest waypoint

Field names can differ slightly, so print one record from each file first. Not every stop is in the waypoint list, so use the sol fallback for images that don’t match.

4. Limits to state in your pitch
The position is the rover’s, not the photographed ground. Navcam and hazcam images show roughly the nearest few tens of meters, so treat the photo as “terrain around this point.”
You also get viewing direction. extended.mastAz is the rover-relative azimuth that the mast is pointing. Add the rover’s heading (yaw from the waypoint file) to get a compass direction, and you can draw a little view-direction cone on the map. 
patreon
Pick photos that look down and to the side. Front and rear hazcams, or navcams with negative mastEl, show the ground surface best for “what does this terrain look like.”
How it fits your planner
At each geolocated photo, sample your orbital layers (Trek thermal, slope, USGS geologic unit).
Label the photo with a terrain class: sand, bedrock, rocky, or slope.
For a site no rover has visited, classify its terrain with the same orbital layers and show the matching Perseverance photos as “expected ground view.”