# Mars Mission Planner

**NASA Space Apps Challenge 2026 · "Interplanetary Survival Guide: Martian Map"**

An interactive Mars map for **mission managers**, not scientists. Pick a place on Mars and see, in plain language,
what the ground, the air and the radiation are like there, and what a crewed trip to it would involve.

The questions it is built to answer for any candidate site:

- Is a crewed mission possible here?
- What would it need (gear, rover, power, time outside)?
- What are the limits and the risks?

## What you can do

1. **Globe** – start on a 3D Mars (real Viking colour map). Search or pick a place and fly to it.
2. **Layered map** – a 2D map with switchable layers, each with a legend in real units, the data source and a
   one-sentence "what this means":
   - Basemap: Viking colour (global), CTX 5 m and HiRISE 25 cm photos around Jezero and Gale, hillshade from a
     blended HRSC/MOLA elevation model with 1 m HiRISE terrain in focus areas. The cursor shows real elevation.
   - Terrain: slope for Jezero and Gale (overview + landing-area detail).
   - Environment: modelled radiation dose, ground and air temperature, air pressure, wind, sunlight, dust,
     CO₂ frost, daily MARCI weather photos, MCS atmosphere profiles, MAVEN upper-atmosphere passes.
   - Missions: landing sites and surface weather stations (Curiosity REMS, Perseverance MEDA, InSight).
   - Place names and search from the IAU/USGS nomenclature.
3. **Trips** – place waypoints, plan a route, save trips, and replay past missions (Perseverance traverse).
4. **Trip in 3D** – open any trip as a 3D terrain scene built from the same elevation and photo tiles.

Planned (not built yet): site scorecard (0–100 + GO / CAUTION / NO-GO), side-by-side site comparison,
space-weather strip (NASA DONKI), printable one-page mission brief.

## Quick start

You need **Node 20.19+ or 22+** (Vite 8). For the map tiles you also need **Docker** and `make`.

```sh
# 1. Build a small set of map tiles (coarse global elevation + colour, ~10 min, no huge downloads)
make tiles-quickstart

# 2. Serve the tiles locally (HTTP Range + CORS on :8787) – keep this running
make tiles-serve

# 3. In another terminal: start the app
cp pipeline_web/.env.example pipeline_web/.env   # VITE_TILES_BASE_URL=http://localhost:8787
cd pipeline_web && npm install && cd ..
make web                                         # http://localhost:5173
```

Without tiles the globe still works; the map will be mostly empty.

Other useful commands:

```sh
make web-test                 # unit tests (Vitest)
cd pipeline_web && npm run build   # type-check + production build
make tiles-all                # full-resolution tiles (tens of GB download, hours)
make -C tiles layers          # mission heatmaps (slope, radiation) -> data/processed
make -C tiles labels          # place names -> pipeline_web/public/data/nomenclature.geojson
```

All tile targets, sizes and run times are in [`tiles/README.md`](tiles/README.md).

## How it is put together

```
pipeline_web/        The app (Vite + React + TypeScript + Tailwind)
  src/globe/         Landing screen: three.js globe
  src/map/           2D map: MapLibre GL 5, PMTiles, Mars maths (mars.ts)
  src/layers/        Layer registry, legends, charts, time controls
  src/trips/         Trip planner, saved trips, past missions
  src/trip3d/        A trip as a 3D terrain scene (three.js)
  public/data/       layers.json, missions, place names, atmosphere data
tiles/               GDAL-in-Docker pipeline: NASA/USGS/ESA rasters -> static .pmtiles (tiles/out/, git-ignored)
data/processed/      Small heatmap outputs used by the app
config/sites/        Site areas of interest (YAML)
docs/                Data-source notes, specs and plans
web-3d/, frontend/   Earlier prototypes, kept for reference only
```

Design choices worth knowing:

- **Everything heavy is done offline.** Heatmaps are coloured, georeferenced PNGs made by the pipeline, never in the
  browser. Tiles are static PMTiles files that can be hosted on any bucket/CDN with HTTP Range and CORS
  (`VITE_TILES_BASE_URL`).
- **Mars, not Earth.** Mars radius is 3,396,190 m. MapLibre assumes Earth, so its built-in scale bar is wrong for
  Mars; all distances go through `pipeline_web/src/map/mars.ts` (unit-tested). Rasters use
  `+proj=longlat +R=3396190 +no_defs` (or IAU_2015:49900), never EPSG:4326 as a real CRS.
- **Flat map only.** The map is 2D Web Mercator; elevation is shown as hillshade and a cursor readout. Real 3D
  terrain lives in the Trip-in-3D screen.
- **High detail only where it matters.** CTX, HiRISE and fine terrain are built for the regions in
  [`tiles/regions.json`](tiles/regions.json) (Jezero, Gale). Elsewhere the map stops at zoom 7.

## Data

All data is open NASA / USGS / ESA / university data. The full list with links and what each one feeds is in
[`DATA_SOURCES.md`](DATA_SOURCES.md). Main ones:

| Data | Used for |
|---|---|
| HRSC–MOLA blended DEM 200 m (USGS) | Global elevation, hillshade, slope |
| HRSC DTMs 50 m (ESA/DLR/FU Berlin), HiRISE DTMs 1 m | Detailed terrain around Jezero and Gale |
| Viking MDIM 2.1 colour mosaic (NASA/JPL/USGS) | Map colour, globe texture |
| Murray Lab CTX mosaic 5 m, HiRISE RDR 25 cm | Close-up photos in regions |
| IAU/USGS Gazetteer of Planetary Nomenclature | Place names and search |
| Montabone dust climatology, MACDA v2, MARCI, MCS, MAVEN NGIMS | Atmosphere and climate layers |
| Curiosity REMS, Perseverance MEDA, InSight APSS | Surface weather stations |
| Perseverance traverse (NASA/JPL MMGIS) | Past-mission trips |

**Licences:** most products are US government works, but some carry citation requests (Murray Lab CTX) or
CC BY-SA terms (HRSC, Montabone dust). Credits are shown in the app; confirm the terms before public release.

## Limits (read before trusting a number)

- Radiation is **modelled** from elevation, not measured everywhere. Weather station values come from a handful of
  landers only.
- Fine detail exists only for Jezero and Gale. Other places show 200 m terrain and ~232 m colour at best.
- Trip speeds and slope limits are stated estimates, not mission figures.
- Scoring (GO / CAUTION / NO-GO) is not implemented yet; nothing in the app is a mission recommendation.

## Team

Built for NASA Space Apps 2026. Project notes for contributors (and for Claude Code) are in [`CLAUDE.md`](CLAUDE.md).
