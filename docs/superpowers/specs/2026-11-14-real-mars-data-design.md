# Real Mars data, three sites, pan and zoom: design

Date: 2026-11-14. Builds on `2026-11-14-mars-explorer-design.md`.

## Intent
The globe is procedural today. The goal is to wrap it in the real Mars map, make each pin sit exactly on its real feature at its real elevation, and let a visitor pan and zoom around the landscape of three places once they descend: Jezero Crater, Gale Crater and Olympus Mons. The reason, from the original brief, is that zooming in should show actual Mars landscape instead of invented terrain.

## Goals
- Real imagery on the globe at every zoom level of the orbit view.
- Pin coordinates taken from the IAU/USGS Gazetteer, not typed by hand.
- Real elevation and imagery on the surface, with pan and zoom, light enough to ship as static files.
- Procedural fallback whenever real data is missing or fails to load.

## Non-goals
- Rotate or tilt on the surface (fixed view direction).
- Tile pyramids per site, HiRISE-level detail, a tile proxy server, FastAPI.
- The other three places (Valles Marineris, Hellas, Elysium Mons): removed for now.

## Anti-goals
- A page that breaks or goes blank when tiles are unreachable or WebGL fails.
- Invented detail passed off as data. Any cosmetic micro-detail is labelled as such.
- Data that cannot be redistributed: licences are checked before sharing outside the team.

## Constraints
- React + Vite + TSX, three.js, existing flights and view state machine stay.
- Pure modules (tile math, surface navigation) are unit-tested without WebGL.
- Python only for build-time scripts under `tools/`. Runtime stays static.
- Each site pack under a size budget (start at 10 MB), enforced by the bake script.

## Approaches considered
1. **Data source.** Live from NASA/Caltech servers: no storage, but depends on third-party uptime and CORS. All baked: offline and deterministic, but gigabytes to download and high-resolution zoom limited to few places. **Hybrid (chosen):** live global imagery for the globe, baked packs for the three surfaces.
2. **Surface build.** Tile pyramid per site: detail follows the camera and total bytes stay small, but needs tile streaming and stitching between levels. Coarse map plus one sharp inset: sharp where it matters, blurry elsewhere. **One fixed map per site (chosen):** simplest and smallest, detail is spread evenly and the zoom floor is set by region size over map pixels.
3. **Camera.** **Pan and zoom (chosen)** versus pan, zoom and rotate. The second needs more controls and tests.
4. **Rejected libraries.** MapLibre, react-map-gl and deck.gl assume Web Mercator tiles and would replace the camera flights. CesiumJS could handle a Mars ellipsoid but would be a full rewrite.

## Decisions as made
- Hybrid data, three sites, one fixed map per site, pan and zoom.
- Elevation 2048 px 16-bit, imagery 4096 px greyscale tinted by a low-resolution colour layer. Builder's call to raise Olympus Mons elevation to 4096 if the budget allows.
- Proposed regions (my call, adjustable): Jezero 80 km, Gale 200 km, Olympus Mons 700 km. Resulting imagery about 20, 49 and 171 m/px. The camera's field of view is 40 degrees (checked in `MarsScene.ts`); on a 1080 px screen one pixel covers about 0.00067 times the camera distance, so the zoom floors are about 29, 72 and 254 km of camera distance, which is about 15, 38 and 132 km of height above the ground with the fixed tilted view. The usable zoom range below the starting view is therefore only about 3 times.
- Pins stay on the globe at the Gazetteer position. Pins are hidden during descent and on the surface, so sampling elevation for them would have no visible effect, and it would force loading pack data at startup. Dropped from the approved plan.
- Surface shading uses mesh normals. Normals from the height image (approved plan) are dropped for now: they need a float height texture and extra shader work. Revisit only if lighting looks flat in the browser check.
- Pack heights are shipped as gzip-compressed 16-bit binary, not PNG: browser canvases decode 8-bit only, so a 16-bit PNG would lose precision.
- Vertices stay on the sphere, which matters for Olympus Mons: its edge falls about 18 km below a flat plane, comparable to its 22 km height.
- Photos carry baked shadows, so the sun lights them gently.

## Unverified at design time
- NASA Trek tile path, layers and CORS (capabilities URL returned 404, folder 403).
- Gazetteer entries for the three features (coordinates come from its downloadable center-points file at build time).
- Native resolution, extent and file size of the elevation and imagery products per site. Known from search only: Gale has a USGS merged DEM at 1 m, 25 cm orthophoto, HRSC 30 m and CTX 18 m terrain mosaics; Jezero has a USGS HiRISE terrain model and orthomosaic over roughly 77.22 to 77.58 E, 18.31 to 18.67 N; Olympus Mons has an HRSC terrain mosaic at 150 m/px.
- Licences: MOLA listed CC0, HRSC listed CC BY-SA 3.0 IGO, some mirrors list ODbL or nothing.

## Left to the builder
- Final region sizes and an optional per-site anchor point (for example a landing area instead of the crater centre), each recorded with a reason.
- Grid resolution, taper margin width, exaggeration per site, pack file formats within the budget.
- Colour source for the tint layer.
- The spike (step 0) picks the actual Trek layer, or falls back to a baked global image.

## Work order
0. Spike: Trek, per-site data coverage, remote windowed reads. 
1. Three sites and Gazetteer coordinates. 
2. UV alignment and tile math. 
3. Tiled global imagery. 
4. Site packs and real surface. 
5. Pan and zoom core and input. 
6. Attribution. 
Before all of it: fix the four Important findings from the whole-branch review of the first prototype.
