# Data architecture: which stores we need and why

## 1. Workload analysis

| Workload | Shape | Volume (Jezero, one site) | Latency need |
|---|---|---|---|
| Terrain rasters (DEM, slope, cost, hillshade) | Written once per site, read in windows | ~0.4 GB at 2 m (cost + derived) | Window read < 100 ms |
| Map tiles (Trek layers, PMTiles) | Read-only, cacheable | Few GB | Served from CDN/S3 |
| Vector context (traverse, waypoints, geology, images index) | Read-mostly, spatial queries | Tens of MB | Bbox / point queries < 100 ms |
| POV photos | Write once, read many | 100s of JPEGs per site, growing | Browser-friendly CDN |
| Route planning | CPU-bound, same query repeats | One route per request | **Interactive: p95 < 1 s** |
| Space weather / env time series (DONKI, MEDA, RAD) | Append-only, time-range reads | Thousands of rows per site | Range query < 200 ms |
| Trip telemetry during an EVA | Continuous stream, many writers, must be logged | ~1 msg/s per crew member (estimate) | HUD update < 200 ms; log is durable |
| Plans, users, crews, trip metadata | Relational, transactional | Small | < 100 ms |

## 2. Measured: route planning speed

`skimage.graph.route_through_array` (minimum-cost path, one core) on the real cost raster, a long route across the site:

| Grid | Cells | Time | Steps |
|---|---|---|---|
| 2 m (native work res) | 29.5 M | **6.2 s** | 6,247 |
| 4 m (downsampled) | 7.4 M | **1.4 s** | 3,127 |

Conclusion: at 2 m the planner cannot answer interactively. Plan on a coarser grid (4 m, maybe 8 m) and refine only the corridor at 2 m. Cache results. This drives the Redis design below. Measure again after the change.

## 3. Recommended stores

### 3.1 Object storage: S3 (MinIO locally)
- Use for: COG rasters (`cost.tif`, `slope.tif`, ...), PMTiles basemaps, POV photo copies, `manifest.json`, raw source archives.
- Backend reads raster windows directly: `rasterio` with `/vsis3/` (GDAL HTTP range reads). No database is needed for the raster itself.
- Frontend gets presigned URLs or a CDN path. Never proxy big files through the API.

### 3.2 PostgreSQL + PostGIS + TimescaleDB (the main database)
One engine covers the relational, spatial, document and time-series needs. This avoids running four databases.
- **Relational**: sites, plans, crews, trips, users.
- **Spatial (PostGIS)**: traverses, waypoints, geologic units, image locations, plan waypoints, cached routes. Bbox and "nearest" queries use GiST indexes.
- **Document-like (JSONB)**: suit parameters, source metadata, manifests. Indexed with GIN where needed. A separate document store (MongoDB) is **not needed**.
- **Time series (Timescale hypertables)**: space weather events, MEDA/RAD measurements, archived trip telemetry.

Core tables (outline, not final DDL):

```
sites            (id, name, bbox geom, manifest jsonb)
layers           (id, site_id, kind, uri s3://..., res_m, crs, meta jsonb)
traverses        (id, site_id, geom linestring, source)
waypoints        (id, site_id, sol, site, drive, geom point, yaw, roll, pitch, tilt)
images           (id, site_id, imageid unique, sol, site, drive, camera, geom point null,
                  view_dir_deg, s3_key, source_url, join_method, terrain_class, meta jsonb)
geologic_units   (id, site_id, unit_code, unit_type, geom multipolygon)
environment_baseline (site_id, values jsonb, verified bool per field)
space_events     [hypertable on time] (time, site_id, kind CME|FLR|SEP, payload jsonb)
env_measurements [hypertable on time] (time, site_id, metric, value, unit)
plans            (id, site_id, crew_id, status, params jsonb (suit limits, eva hours), created_at)
plan_waypoints   (plan_id, seq, geom point, kind science|shelter|habitat, dwell_min)
routes           (id, plan_id, geom linestring, cost, dose_mgy, time_min, grid_m, algo_version, created_at)
trips            (id, plan_id, crew_id, status, started_at, ended_at)
trip_telemetry   [hypertable on time] (time, trip_id, crew_id, lat, lon, o2_pct, dose_mgy, ...)
trip_events      [hypertable on time] (time, trip_id, type, payload jsonb)
```

Why not MongoDB: our joins are spatial and relational (plan → site → images near a route). PostGIS does these natively. JSONB covers the flexible parts.

### 3.3 Redis: hot state, cache, live fan-out
- **Live trip state**: one hash per trip (`trip:{id}:state`): position, heading, O2, cumulative dose, current shelter target. Read by the HUD and by the planner's "live" view.
- **Pub/Sub or Streams to WebSocket**: pushes state changes to the HUD in < 200 ms.
- **Route cache**: key = `route:{site}:{grid_m}:{start}:{goal}:{suit_hash}`, TTL 24 h. Biggest latency win for repeated planning.
- **DONKI / env cache**: latest space-weather snapshot, TTL 1 h. Keeps us under the NASA quota.
- **Rate limits** on the API.
- Persistence: AOF on, but Redis is not the source of truth. Everything important is also in Kafka or Postgres.

### 3.4 Kafka (Redpanda in dev): the trip event log
Needed for the requirement "log the process when a trip is ongoing": every telemetry message and event is kept durably, can be replayed, and feeds several consumers.
- Topics (keyed by `trip_id` so each trip stays ordered):
  - `trip.telemetry`: raw sensor-like messages from the HUD/simulator.
  - `trip.events`: hazard alerts, shelter reroutes, EVA started/ended.
- Consumers (separate consumer groups):
  1. **state projector**: writes the latest state to Redis.
  2. **archiver**: batch-writes into `trip_telemetry` / `trip_events` (Timescale).
  3. **alerting**: checks thresholds (O2, dose, hazard) and emits `trip.events`.
- Retention 7 days, so a trip can be replayed after the fact.
- Use **Redpanda** (single binary, Kafka API, no ZooKeeper) to keep ops small. Same client code works with Apache Kafka.

**Honest trade-off:** Kafka is more than a 48-hour hackathon needs. If time is short, Redis Streams (`XADD` / consumer groups) gives the same consumer-group and replay pattern in the component we already run. Hide the producer/consumer behind a small interface so the swap is one file.

## 4. Latency budget (targets)

| Path | Target | How |
|---|---|---|
| Route, cache hit | < 50 ms | Redis route cache |
| Route, cache miss | < 1 s | Plan on 4 m (or 8 m) grid, refine 2 m corridor only |
| HUD state update | < 200 ms | Redis state + WebSocket push |
| Map tiles | first paint < 500 ms | PMTiles/COG from S3 via CDN, browser cache |
| Plan / site list | < 100 ms | Postgres with GiST/B-tree indexes |
| Dose / space weather lookup | < 200 ms | Timescale + Redis cache |

## 5. Deployment (dev, docker compose)

```
postgres (postgis + timescaledb)   :5432
redis                              :6379   (AOF on)
redpanda (kafka API)               :9092
minio (S3 API)                     :9000   (buckets: sitepack, images, raw)
api (FastAPI)                      :8000   (plans, routes, /telemetry WS)
worker                              —      (pipeline jobs, consumers)
web (React + Vite)                 :5173
```

## 6. Decisions to confirm
1. Redpanda/Kafka now, or Redis Streams for the demo with Kafka as the stated target? (Recommendation: Redis Streams for the demo if time is tight.)
2. Route grid default: 4 m, or 8 m for speed? (Measure both after the first version.)
3. Keep the raw NASA images, or only links plus a cached thumbnail? (Recommendation: cache thumbnails, keep links to the source.)
