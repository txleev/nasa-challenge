# Mars Mission Planner — NASA Space Apps 2026 ("Interplanetary Survival Guide: Martian Map")

## Product
Interactive map + decision panels for mission MANAGERS (not scientists/astronauts). For a candidate site answer:
Is a crewed mission possible? What does it require? What are the limits and risks?
Focus: low-researched, robot-unreached sites + recent discoveries that suggest new missions.

Screens: (1) map with switchable layers: base imagery, heatmaps (terrain hazard, slope, radiation dose, temperature range),
soft-ground/rock, geologic units, rover traverses, "Recent discoveries" markers; (2) site scorecard: score 0-100 +
GO/CAUTION/NO-GO, top 3 limitations, requirements (gear, EVA limit, crew, rover, power/heating), confidence;
(3) comparison of 2-4 sites; (4) space-weather strip (DONKI); (5) printable one-page mission brief per site.
Validation: scores at Jezero/Gale vs what rovers experienced → new sites (Arcadia Planitia, Hellas floor, Valles Marineris walls).

## Stack
- `pipeline/` Python 3.11. `pipeline/sources/base.py`: `DataSource` (fetch(), get_json(), save_json(), cfg). One file per source.
  rasterio, numpy, geopandas. Heatmaps = colourised georeferenced PNG + bounds, made by the pipeline (never in browser).
- `pipeline_web/` = the one app (Vite + React + TypeScript, Tailwind, PMTiles). Three screens, switched in `src/App.tsx`:
  (1) `src/globe/` landing: three.js globe (from web-3d); picking a place opens the map there.
  (2) `src/map/` + `src/layers/` layered map: MapLibre GL 5 (react-map-gl/maplibre), 2D flat Mercator only (no pitch/terrain in MapLibre; DEM = hillshade + elevation readout; high detail only in tiles/regions.json). "Trips" tab = `src/trips/` (waypoints, saved trips, past missions).
  (3) `src/trip3d/` trip in 3D: three.js terrain scene (from frontend/) fed by `tripSite.ts`, which builds the landscape from dem.pmtiles + HiRISE/CTX/Viking tiles for any trip.
- `pipeline/analysis/` trip analysis service (`make analysis`, :8788, proxied at /api by Vite). `rules.py` decides score/verdict/bands (unit-tested,
  never the LLM); the LLM (`narrate.py`) only explains them; `guardrails.py` rejects any number/verdict/probability not in the data -> 1 retry -> template.
  LLM chain: local OpenAI-compatible server (LM Studio) when LOCAL_LLM_URL is set -> OpenRouter free models (OPENROUTER_API_KEY) -> Claude (ANTHROPIC_API_KEY); next one on failure. Keys only in git-ignored .env.local.
  Never show success probabilities: no outcome data exists.
  `web-3d/` and `frontend/` are the original apps, kept for reference only. Mars constants/maths only in `pipeline_web/src/map/mars.ts` (unit-tested).
  MapLibre thinks it is Earth (distances ×1.878): never use ScaleControl (Earth metres); use mars.ts helpers.
- `tiles/` GDAL-in-Docker basemap pipeline → static `tiles/out/*.pmtiles` (git-ignored), served via `VITE_TILES_BASE_URL`.
  `make tiles-quickstart`, `make -C tiles dem|viking|ctx|labels|all`. Details + gotchas: `tiles/README.md`.
- `data/raw/` git-ignored downloads; `data/processed/` small outputs for web. Site AOIs: `config/sites/<name>.yaml`.
- Commands: `make web`, `make tiles-serve`, `make analysis` (+ `make analysis-setup` once), `make analysis-test`, `make web-test`.
- Data contract: `.claude/skills/data-contract/SKILL.md` (only shared interface). Source details: `.claude/skills/nasa-data-sources/`.

## Data sources (fixed — ask before adding)
Trek WMTS tiles · USGS Astrogeology (SIM 3292 geologic map, MOLA/site DEMs) · Curiosity path (hand-digitised GeoJSON) ·
Perseverance raw images + M20 waypoints/traverse · Worldview/GIBS (Earth analog, minimal) · CCMC DONKI (done: `pipeline/sources/donki.py`) ·
RAD/REMS baseline constants (`data/processed/environment_baseline.json`) · curated `data/processed/discoveries.geojson`
(never invent entries/coordinates; leave TODO).
Basemap (approved 2026-11-14): HRSC-MOLA blended DEM 200 m (USGS) · Viking MDIM 2.1 colour mosaic (USGS) ·
Murray Lab CTX global mosaic 5 m (regions only) · IAU/USGS nomenclature (labels + search) ·
HiRISE RDR 25 cm (region focus boxes) · HRSC DTMs 50 m (regions; DLR HMC-30 + PDS DA4 via ODE search).

## Mars geo facts
Radius 3,396,190 m. USGS lon 0-360E vs Trek -180..180 → always normalise. Never EPSG:4326; use IAU_2015:49900
or `+proj=longlat +R=3396190 +no_defs`.

## UI rules
- Plain language first, numbers second. Every layer and score has a one-sentence "what this means".
- Every number shows unit, data source, confidence label (High/Medium/Low from resolution + coverage).
- Every heatmap has a legend with real units, colour-blind-safe sequential palette (viridis/cividis); diverging only for above/below a threshold.
- Max 5 layers visible by default; rest behind "More layers". No jargon without a tooltip.
- Scores are explainable: show the 3 factors that moved the score most.

## Rules
Token and loop discipline:
- Hackathon mode: working demo > perfect code. Smallest change that works. No refactors unless asked.
- Task with >3 steps: write a 3-7 line plan, then execute. Don't re-plan unless something fails.
- Max 2 attempts at the same fix. On the 3rd failure STOP: write what you tried + exact error, ask.
- Never loop on re-reading the same file, re-running the same failing command, re-searching the same query.
- Don't explore the whole repo. Read only files named in the task or listed here. Narrow grep before opening a file.
- Never read `data/raw/` or any file > 200 KB. Rasters: `gdalinfo` / `rio info`. JSON: `jq 'keys'` or `head -c 2000`.
- Never print full API responses: counts, keys, one sample record.
- Network: timeout 20 s, max 2 retries with backoff. Cache every download in `data/raw/` and reuse.
- No new dependencies or data sources without asking.
- Ask instead of guessing when a choice changes the data contract (file names, JSON schemas).
- Done: one-paragraph summary + files changed. No recap of steps.
- Suggest /compact at ~50% context; new session per major feature.

Delegation:
- One subagent per independent task; give it exact files + output contract; it returns a <=10 line summary.
- Don't delegate tasks that need this conversation's context.
- Agents: data-source-builder, geo-processor, mission-analyst, map-dashboard, verifier (read-only), pitch-writer.
- Commands: /source /site /layer /score /check /pitch. Parallel work: `docs/parallel.md`.
