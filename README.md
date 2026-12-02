# Mars Mission Planner

A Mars mission planner for mission managers, built for NASA Space Apps 2026 ("Interplanetary Survival Guide: Martian Map"). Pick a place on Mars, plan a surface trip across it, see the real landscape in 3D, and get a plain answer: is this trip possible, what does it need, and what are the risks?

## Demo

<video src="docs/demo/trip-planning-3d-rover-dark.gif" controls muted playsinline width="100%"></video>

If the player does not show, [download the demo video (MP4, 20 s)](docs/demo/trip-planning-3d-rover-dark.mp4).

In the video: the globe landing page, "Plan a trip", a search for Jezero crater (the map flies there with the slope heatmap), four waypoints, "Open in 3D", a closer rotated look at the terrain, then the Analysis tab. Switching the trip from "Astronaut on foot" to "Crewed rover" recalculates the verdict from CAUTION 15/100 to CAUTION 65/100, and the charts dashboard shows what moved the score. A shorter version without the mode switch is [here](docs/demo/trip-planning-3d-dark.mp4).

## What it does

1. **Globe.** A three.js Mars globe with the real Viking colour map. Pick a place, open the map or start planning a trip.
2. **Layered map.** A flat MapLibre map of Mars with switchable layers (Viking colour, CTX and HiRISE close-ups, elevation hillshade, slope and radiation heatmaps, place names, landing sites). The Trips tab places waypoints, picks how the trip is travelled (on foot, crewed rover, robot) and saves trips. Past rover missions can be opened as trips too.
3. **Trip in 3D.** The trip's landscape is built from the same elevation and imagery tiles. The route avoids ground too steep for the travel mode. The Analysis tab gives a score from 0 to 100, a GO / CAUTION / NO-GO verdict, the risks to plan for, where on the route they are, and a charts dashboard.

The app never shows a success probability: no outcome data for crewed Mars trips exists.

## How it works

### Appendix A: from Mars map data to trip facts

![Data pipeline: NASA, USGS and ESA Mars maps are reprojected and packed into map tiles offline; the browser reads them to route and measure a trip into trip facts.](docs/diagrams/data-pipeline.png)

Public Mars maps are turned into map tiles once, offline (GDAL in Docker, `tiles/`). The browser reads only the bytes it needs from those tiles to route the trip on the elevation model and measure it: distance, climb, steepest slope, time on the move, nights out, cosmic-ray dose, season, and the resolution of the data used. The result is one JSON document, the trip facts.

### Appendix B: how a trip gets its verdict

![Trip analysis: trip facts are checked, fixed rules decide score and verdict, a language model writes the explanation, and guardrails reject any text that does not match the data.](docs/diagrams/analysis-pipeline.png)

- **Rules decide** (`pipeline/analysis/rules.py`, unit-tested). Six risks each get a Low, Medium or High band from fixed thresholds. Score = 100 − 15 per Medium − 35 per High. NO-GO if steep ground is High; CAUTION if any risk is High or the score is below 70; otherwise GO.
- **The LLM explains** (`narrate.py`). It receives the rule results as fixed facts and writes the plain-words text as strict JSON. It is tried in order: a local model (LM Studio), OpenRouter free models, then Claude.
- **Guardrails check** (`guardrails.py`). Any number not in the data, a verdict different from the rules', a success probability, a link, or a missing risk factor rejects the text. The model gets one retry with the problems listed; after that, or with no model set up, a template written from the rules is shown. The screen labels every explanation as AI or template.
- **Offline**, the browser runs the same rules itself (`pipeline_web/src/trip3d/localAnalysis.ts`).

The diagrams are also available as SVG and HTML in `docs/diagrams/`.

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

Needs Node 20+, Python 3.11 and Docker (for the tiles).

```sh
make tiles-quickstart              # once: coarse global elevation + Viking colour tiles into tiles/out (~10 min)
cd pipeline_web && npm install && cd ..
cp pipeline_web/.env.example pipeline_web/.env.local   # VITE_TILES_BASE_URL=http://localhost:8787

make tiles-serve                   # tiles on :8787
make analysis-setup                # once: Python venv for the analysis server
make analysis                      # trip analysis on :8788 (Vite proxies /api to it)
make web                           # app on http://localhost:5173
```

The AI explanation is optional. Put any of these in a git-ignored `.env.local` at the repository root: `LOCAL_LLM_URL` (an OpenAI-compatible local server such as LM Studio), `OPENROUTER_API_KEY` or `ANTHROPIC_API_KEY`. Without them the rules still run and the template text is shown. Keys stay on the analysis server and never reach the browser.

Tests: `make analysis-test` (Python rules, guardrails, server) and `make web-test` (Vitest).

Full-resolution tiles (CTX, HiRISE and HRSC regions) take tens of GB and hours: `make tiles-all`. Details and gotchas are in `tiles/README.md`.

## Repository layout

| Path | What it is |
|---|---|
| `pipeline_web/` | The app (Vite, React, TypeScript, MapLibre GL, three.js): `src/globe/`, `src/map/`, `src/trips/`, `src/trip3d/` |
| `pipeline/analysis/` | Trip analysis server: input schema, rules, LLM narration, guardrails |
| `tiles/` | GDAL-in-Docker tile pipeline that writes `tiles/out/*.pmtiles` |
| `data/processed/` | Small processed outputs read by the app |
| `docs/` | Data sources (`map_datasources.md`), diagrams, demo videos |
| `web-3d/`, `frontend/` | Earlier prototypes, kept for reference (`web-3d/README.md`) |

## Data and credits

Elevation: HRSC-MOLA blended DEM, 200 m (USGS Astrogeology); HRSC terrain models, 50 m (DLR / ESA). Imagery: Viking MDIM 2.1 colour mosaic (NASA / JPL / USGS), CTX global mosaic (NASA / JPL / MSSS / The Murray Lab), HiRISE (NASA / JPL / University of Arizona). Names: IAU / USGS Gazetteer of Planetary Nomenclature. Radiation baseline: Curiosity RAD (Hassler et al. 2014). Full list with links and licence notes: [`docs/map_datasources.md`](docs/map_datasources.md).
