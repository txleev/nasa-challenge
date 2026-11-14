# Pipeline sources: status and base

Every source is a `DataSource` subclass in `pipeline/sources/`, registered in `pipeline/sources/__init__.py`.
Run them with `python -m pipeline.run [--only name1,name2]` from `backend/`, or inside the container (see `backend/README.md`).

| # | Source | Module | Status | What it produces | Notes |
|---|---|---|---|---|---|
| 1 | NASA Trek WMTS | `trek.py` | working | `data/raw/trek/layers.json`, tile URL builder | Tiles are pictures. Layer names need the `Mars_` prefix. Tile URL needs the double slash `1.0.0//default/...`. |
| 2 | USGS (HiRISE DTM, SIM 3292) | `usgs.py`, `fetch_dem.py` | DTM working; geology download ready, clip is phase 2 | `dem_window.tif`, `sim3292_database.zip` (~790 MB) | DTM is read by HTTP range request; only the bbox is downloaded. |
| 3 | Curiosity path | `curiosity_path.py` | validator ready; waiting for hand trace | `sitepack/curiosity_path.geojson` | Needs `data/manual/curiosity_path.geojson` (about 15 points). Reports `missing` until then. |
| 4 | Perseverance raw images | `m2020_images.py` | working | `sitepack/images.json` (100 images, 100 geolocated) | Joins on (site, drive), falls back to nearest sol. Gives view direction = yaw + mastAz. |
| 4b | Perseverance traverse + waypoints | `fetch_m2020.py` | working | `traverse.geojson` (36,661 pts), `waypoints.json` | Waypoints use the full `M20_waypoints.json`. |
| 5 | NASA GIBS / Worldview | `worldview.py` | working (capabilities only) | `raw/worldview/gibs_capabilities.xml` | Earth only. The frontend loads tiles directly. |
| 6 | NASA DONKI (CCMC) | `donki.py` | working, no key needed | `raw/donki/*.json`, `mars_space_weather.json` | Uses the CCMC endpoint, so the api.nasa.gov quota no longer applies. Adds WSA-ENLIL runs with Mars arrivals (10 in the 30-day window on the first run). |
| 7 | Curiosity RAD/REMS baseline | `environment.py`, `config/environment_baseline.json` | working; values **not verified** | `sitepack/environment_baseline.json` | Placeholder dose and pressure model. Every value has `verified: false` until checked against its paper. |

## Design rules applied
- **Cache first.** Each source writes under `data/raw/<name>/`; `get_bytes_cached` skips existing files.
- **One source failing does not stop the run.** `run.py` logs the error and continues.
- **Rate limits fail fast.** A 429 raises `RateLimited` with a clear message. We never sleep for hours.
- **Generic User-Agent.** No personal data is sent to external services.

## Open items
- PDS RAD archive path is not confirmed. The `pds_ppi_msl_search` config value points to the PDS PPI search page, not a file.
- Validate the `environment` numbers against their papers before they go in the pitch.
- `usgs.clip_to_site` needs geopandas; it is not installed yet.
- Risk rule: any non-minor Mars hit within ±2 days gives NO-GO, including glancing blows. Decide whether glancing blows should be CAUTION instead.
- README (user-maintained) lines 56-57 show the Trek pattern without the double slash and the layer name without the `Mars_` prefix. Both are wrong per the verified checks. The user should decide whether to update them.
