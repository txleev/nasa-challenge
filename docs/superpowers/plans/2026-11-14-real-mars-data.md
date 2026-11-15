# Real Mars Data Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Wrap the globe in real Mars imagery, take pin coordinates from the Gazetteer, and let a visitor pan and zoom over real elevation and imagery at Jezero, Gale and Olympus Mons.

**Architecture:** Two seams already exist and stay: `TerrainProvider` (surface) and, new, `ImageryProvider` (globe). Globe imagery is a layered tile overlay on top of the procedural globe, which remains the fallback. Surface views come from one baked pack per site (16-bit heights, greyscale photo, small colour tint) built by a Python script and shipped as static files. Surface panning is a pure navigation module that the scene drives; the view state machine does not change.

**Tech Stack:** React 19, Vite, TypeScript, three.js 0.187, Vitest. Build-time only: Python 3 venv with rasterio (bundles GDAL), numpy, Pillow, stdlib `unittest`.

**Spec:** `docs/superpowers/specs/2026-11-14-real-mars-data-design.md` (read it with this plan). Prototype spec: `docs/superpowers/specs/2026-11-14-mars-explorer-design.md`.

## Global Constraints

- React + Vite + TSX and three.js; the existing flights (`engine/flight.ts`) and view state machine (`lib/viewMachine.ts`) stay.
- Pure modules are unit-tested without WebGL. Scene and shader work is verified in a real browser.
- Python only for build-time scripts under `tools/`. Runtime stays static files.
- Each site pack stays under a size budget, start at 10 MB, enforced by the bake script.
- Procedural fallback whenever real data is missing or fails to load. Never a blank page.
- Scope is three places: `olympus-mons`, `jezero`, `gale`. Valles Marineris, Hellas and Elysium Mons are removed.
- Surface camera: pan and zoom only, fixed view direction, no rotate or tilt.
- Longitude is east-positive, -180 to 180, in the app. The Gazetteer file is east 0 to 360.
- Camera: `PerspectiveCamera(40, ...)`, `MARS_RADIUS = 1` world unit. New constant `MARS_RADIUS_KM = 3389.5` (my call: IAU mean radius).
- All user-facing text lives in `web/src/data/strings.ts` (credits text excepted: `web/src/data/credits.ts`).
- Git: the repo root holds an untracked user file `Mars Map Resources.xlsx`. Never `git add -A`; add explicit paths. Git writes need the sandbox disabled. Commits end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- Resolution claims come from the spike findings (Task 3), not from memory.

## Review Focus

Inputs and failures the spec implies but no happy-path test covers, most likely first:

1. A phone or old GPU whose max texture size is under 4096, or a browser with no WebGL2: still renders (downscaled image, or procedural, or the list fallback), never blank. Pinned in Task 1 and Task 8.
2. A tile or pack that 404s, is offline, is corrupt, or has the wrong byte length: app falls back to procedural, no unhandled rejection. Pinned in Task 6 and Task 8.
3. Panning to the region edge, zooming to both limits, trackpad wheel bursts, drag plus pinch at once: stays clamped, never NaN, camera never below the ground, terrain never clipped by the near plane. Pinned in Task 9.
4. Back or select pressed mid-flight, mid-pan, or with reduced motion on: no visual jump, always ends in orbit. Pinned in Task 2 and Task 9.
5. Longitude wrap and poles in the tile grid (a camera at lon 179.9 must request tiles at both ends of the grid). Pinned in Task 5.

---

### Task 1: No-WebGL fallback is never a blank page

Fixes review findings 1 and 4 of the prototype.

**Files:**
- Modify: `web/src/lib/webgl.ts`, `web/src/lib/webgl.test.ts`, `web/src/components/MarsCanvas.tsx`, `web/src/App.tsx`, `web/src/App.test.tsx`, `web/src/styles/app.css`
- Create: `web/src/components/MarsCanvas.test.tsx`

**Interfaces:**
- Produces: `hasWebGL(): boolean` (probes `webgl2` only). `MarsCanvasProps.onUnavailable(): void`, called when constructing the scene throws.

- [ ] **Step 1: Write failing tests.**
  - `webgl.test.ts`: `it('probes webgl2 only')`: spy `getContext`; after `hasWebGL()` expect it was called with `'webgl2'` and never with `'webgl'`; with a mock that returns an object only for `'webgl'` (null for `'webgl2'`), `hasWebGL()` is `false`.
  - `MarsCanvas.test.tsx`: `vi.mock('../engine/MarsScene')` so the constructor throws; render `MarsCanvas` with a spy `onUnavailable`; expect it called once and no error thrown.
  - `App.test.tsx`: extend the `MarsCanvas` mock with a button `unavailable` that calls `props.onUnavailable`; clicking it shows `role="alert"` with the `noWebGL` string and the place list still works.
- [ ] **Step 2:** Run `npm test` in `web/`; expect the three new tests FAIL.
- [ ] **Step 3: Implement.** `hasWebGL` drops the `webgl` fallback. `MarsCanvas` wraps `new MarsScene` in try/catch and calls `latest.current.onUnavailable()`. `App` holds `webgl` in `useState` with a setter and passes `onUnavailable={() => setWebgl(false)}`.
- [ ] **Step 4:** Run `npm test`; expect all PASS.
- [ ] **Step 5: Fix the phone overlap in `app.css`.** At 640 px and below, with WebGL unavailable, `.fallback` and `.title-card` must not intersect. Approach is yours (flow layout or offsets); do not use magic offsets without a comment.
- [ ] **Step 6: Verify in the browser.** Start `npm run dev -- --port 5173 --strictPort` in `web/`. With Playwright, `addInitScript` to make `HTMLCanvasElement.prototype.getContext` return `null`, resize to 390×844, select a place, and assert via `getBoundingClientRect()` that the notice and the title card boxes do not overlap. Expected: no overlap.
- [ ] **Step 7: Commit** `fix: no-WebGL fallback for WebGL1-only browsers and phone layout`.

---

### Task 2: Flights stay continuous when input arrives mid-flight

Fixes review findings 2 and 3 of the prototype.

**Files:**
- Create: `web/src/engine/blend.ts`, `web/src/engine/blend.test.ts`
- Modify: `web/src/engine/flight.ts`, `web/src/engine/flight.test.ts`, `web/src/engine/MarsScene.ts`

**Interfaces:**
- Produces: `interface Blend { opacity: number; up: number }` and `flightBlend(kind: 'descend' | 'ascend', t: number, start: Blend): Blend`. Descend: opacity goes from `start.opacity` to 1 over t in [0.6, 1] (smoothstep); up goes from `start.up` to 1 over [0, 1]. Ascend: opacity goes from `start.opacity` to 0 over [0, 0.4]; up goes from `start.up` to 0 over [0, 1].
- Modifies: `sampleFlight` adds an arc lift. `createFlight` signature is unchanged.

- [ ] **Step 1: Write failing tests.**
  - `blend.test.ts`: at `t = 0` both kinds return `start` exactly (including reversing at 30% of a descent: `start = { opacity: 0, up: 0.2 }`, ascend at `t = 0` returns the same); at `t = 1` descend returns `{ opacity: 1, up: 1 }` and ascend `{ opacity: 0, up: 0 }`; both fields are monotone over `t` from 0 to 1 in steps of 0.05.
  - `flight.test.ts`: between two near-surface poses 60 degrees apart (`surfacePose` of two different locations) the minimum `position.length()` over samples every 5% is at least 1.2. For `DEFAULT_ORBIT_POSE` to a surface pose, no sample distance exceeds `from.position.length() * 1.001` (descents from orbit keep their present feel). Existing flight tests still pass.
- [ ] **Step 2:** Run `npm test -- blend flight`; expect FAIL.
- [ ] **Step 3: Implement** `blend.ts`. In `sampleFlight` add `bump = 0.35 * theta * sin(PI * e) * (1 - smoothstep(1.5, 3, max(d0, d1)))` to the distance, where `theta` is the angle between the two directions (zero when either end is in orbit, so orbit descents are unchanged).
- [ ] **Step 4:** Run `npm test -- blend flight`; expect PASS.
- [ ] **Step 5: Wire the scene.** `MarsScene` keeps `patchOpacity` as a field. `startFlight` records `startBlend = { opacity: current patchOpacity, up: cameraUpBlend }`. `stepFlight` uses `flightBlend`. On retarget, `ensurePatch` moves the old patch to an `outgoing` slot that fades out over the first 40% of the new flight and is then disposed (also disposed if another retarget arrives). Add a DEV-only `debugPatches(): { count: number; opacities: number[] }` method next to `projectPin`.
- [ ] **Step 6: Verify in the browser.** Descend into Jezero, wait for the surface, press Back, then after about 0.5 s pick Gale. In a Playwright `evaluate`, sample `window.__mars.debugPatches()` and the camera distance each animation frame through the flight. Expected: at least one patch with opacity above 0 on every frame until the old one is gone; no opacity step larger than 0.2 between frames; minimum camera distance during the Jezero to Gale flight at least 1.2. Repeat with Back at 30% of a descent: no opacity or up-vector jump.
- [ ] **Step 7:** Run `npm test` and `npm run build`; expect PASS. **Commit** `fix: continuous blends and arc lift when retargeting flights`.

---

### Task 3: Spike, data sources (findings only, no product code)

**Files:**
- Create: `docs/superpowers/specs/2026-11-14-real-mars-data-spike.md`, `tools/requirements.txt`, `tools/README.md`
- Modify: `.gitignore` (add `tools/.venv/`, `tools/cache/`, `__pycache__/`, `*.tif`)

**Interfaces:**
- Produces: a findings document with one row per question below, each with evidence pasted in (HTTP status and headers, or `rio info` output), and a final decision section. Later tasks read it: Task 6 reads the imagery decision, Task 7 reads the per-site source table and licences.

- [ ] **Step 1: Set up tooling.** Create a venv at `tools/.venv` with the newest Python available (the system Python is 3.9.6, install a newer one if rasterio needs it), install `rasterio numpy Pillow`, record the versions in `tools/requirements.txt`. Network hosts needed: PyPI, `trek.nasa.gov`, `planetarymaps.usgs.gov`, `astrogeology.usgs.gov`, `murray-lab.caltech.edu`, `alasky.cds.unistra.fr`, `planetarynames.wr.usgs.gov`, `asc-planetarynames-data.s3.us-west-2.amazonaws.com`.
- [ ] **Step 2: Answer these, with evidence.**
  1. Live tiles: is there a Mars tile service a browser can use? Start from the user's resource list (`Mars Map Resources.xlsx` at the repo root, 168 strings including `https://trek.nasa.gov/mars/`, `https://planetarymaps.usgs.gov/mosaic/` and the CDS HiPS URL). Record the tile URL template, grid (columns and rows at zoom 0), tile size, zoom range, and whether a tile response carries `Access-Control-Allow-Origin` (check with `curl -sI -H 'Origin: http://localhost:5173' <tile>`). The earlier guess `trek.nasa.gov/tiles/Mars/EQ/Viking_MDIM21_ClrMosaic_global_232m/1.0.0/WMTSCapabilities.xml` returned 404.
  2. Global colour mosaic file: the USGS Viking colour mosaic (232 m/px) direct file URL, format, size, whether `rasterio` can read a window over HTTP (`/vsicurl/`).
  3. Per site (Jezero, Gale, Olympus Mons): the best elevation product covering an 80, 200 and 700 km region respectively (product, URL, extent, native m/px, file size, remote window read yes or no, licence), and the best imagery product (for example the Murray Lab CTX tile names that cover each region, or HRSC or HiRISE orthoimages).
  4. Gazetteer center-points file (`MARS_nomenclature_center_pts.kmz` on the S3 host): download it, list its fields, and record how the six names appear.
  5. Licence and the exact attribution text each source asks for.
- [ ] **Step 3: Write the decisions.** Imagery rule: if question 1 finds a tile service whose tiles are equirectangular and whose responses allow browser reads, Task 6 uses `WmtsImageryProvider` with it; otherwise Task 6 uses `StaticImageryProvider` with one baked global colour image (about 8192×4096) from question 2, produced by `tools/bake_global_image.py`. Also decide per site which sources `tools/sites.json` lists, in fallback order.
- [ ] **Step 4: Verify.** Every row in the findings document has evidence and every "not verified" is stated as such. No number appears without a source line.
- [ ] **Step 5: Commit** `docs: spike findings for Mars data sources`.

---

### Task 4: Three sites with Gazetteer coordinates

**Files:**
- Create: `tools/fetch_locations.py`, `tools/test_fetch_locations.py`, `web/src/data/gazetteer.json`
- Modify: `web/src/engine/constants.ts`, `web/src/lib/geo.ts`, `web/src/lib/geo.test.ts`, `web/src/data/locations.ts`, `web/src/data/locations.test.ts`, `web/src/engine/terrain.ts`, `web/src/engine/terrain.test.ts`, `web/src/engine/flight.test.ts`, `web/src/components/PlaceList.test.tsx`, `web/src/App.test.tsx`, `web/src/App.tsx` if it names removed ids

**Interfaces:**
- Produces: `MARS_RADIUS_KM = 3389.5` and `kmToDeg(km: number): number` (`km / (2 * Math.PI * MARS_RADIUS_KM / 360)`) in `engine/constants.ts` and `lib/geo.ts` respectively.
- Produces: `gazetteer.json` shaped `{ source: string; fetchedOn: string; features: Record<string, { name: string; featureId: number | null; lat: number; lon: number; lonEast360: number }> }` keyed by location id.
- Modifies: `FeatureKind = 'volcano' | 'crater'`. `Location` gains `regionKm: number` and `gazetteerId: number | null`; `spanDeg` stays and is derived as `kmToDeg(regionKm)`. `lat`, `lon` come from `gazetteer.json`. Regions: `jezero` 80, `gale` 200, `olympus-mons` 700. Optional `anchor?: { lat: number; lon: number; reason: string }` overrides the Gazetteer point.
- Python: `to_signed_lon(lon_east_360: float) -> float`, `parse_center_points(kml_text: str) -> list[dict]`, `pick_features(features: list[dict], wanted: dict[str, str]) -> dict`.

- [ ] **Step 1: Write failing Python tests** (`python -m unittest tools.test_fetch_locations`): `to_signed_lon(226.2)` is about `-133.8`, `to_signed_lon(77.5)` is `77.5`, `to_signed_lon(180.0)` is `180.0` or `-180.0` but the same point; `parse_center_points` on a three-placemark KML fixture built from three real rows copied from the downloaded file (Task 3, question 4) returns names, lat and east longitude; `pick_features` raises on a missing name.
- [ ] **Step 2:** Run it; expect FAIL (module missing).
- [ ] **Step 3: Implement** with the standard library only (`zipfile`, `xml.etree`, `urllib`). Match the field layout recorded in Task 3. `python tools/fetch_locations.py` downloads the KMZ into `tools/cache/`, writes `web/src/data/gazetteer.json`.
- [ ] **Step 4:** Run the Python tests; expect PASS. Run the script and check the three entries against the Gazetteer web page for each feature.
- [ ] **Step 5: Write failing TS tests.**
  - `locations.test.ts`: three locations with ids `olympus-mons`, `jezero`, `gale`; every `lat`/`lon` equals the `gazetteer.json` entry unless an `anchor` is set (then `anchor.reason` is non-empty); `spanDeg` equals `kmToDeg(regionKm)` (80 km gives about 1.352 degrees, 700 km about 11.83); `getLocation('hellas')` is `undefined`.
  - `geo.test.ts`: `kmToDeg(59.158)` is about `1`.
  - Update `terrain.test.ts` (`KINDS` is `volcano` and `crater`, drop canyon and basin shape assertions), `PlaceList.test.tsx` (three buttons, hovered id `gale`), `flight.test.ts` and `App.test.tsx` (replace literal coordinate strings with `formatCoords(loc.lat, loc.lon)` computed from `getLocation`).
- [ ] **Step 6:** Run `npm test`; expect FAIL, then implement `locations.ts`, constants, `kmToDeg`, and delete the canyon and basin profiles from `terrain.ts`.
- [ ] **Step 7:** Run `npm test` and `npm run build`; expect PASS.
- [ ] **Step 8: Verify in the browser.** Three pins; each pin's `projectPin(id)` direction equals `latLonToVector3(lat, lon, 1)` normalised.
- [ ] **Step 9: Commit** `feat: three sites with Gazetteer coordinates`.

---

### Task 5: Tile grid maths (pure)

**Files:**
- Create: `web/src/engine/tiles.ts`, `web/src/engine/tiles.test.ts`

**Interfaces:**
- Produces:
  - `interface TileGrid { maxZoom: number; tileSize: number; columns(z: number): number; rows(z: number): number }`
  - `interface TileId { z: number; x: number; y: number }` (x from lon -180 eastward, y from lat +90 southward)
  - `tileBounds(grid: TileGrid, id: TileId): { latMin: number; latMax: number; lonMin: number; lonMax: number }`
  - `zoomForDistance(grid: TileGrid, cameraDistance: number): number` (smallest zoom whose tile pixel is no larger than a screen pixel at that distance, using the 40 degree field of view and a 1080 px reference height; clamped to `[0, maxZoom]`)
  - `visibleTiles(grid: TileGrid, z: number, cameraPosition: Vector3): TileId[]` (tiles inside the visible cap, widened by each tile's own angular radius)
  - `uvFromLatLon(latDeg: number, lonDeg: number): { u: number; v: number }` (`u = (lon + 180) / 360`, `v = (lat + 90) / 180`)

- [ ] **Step 1: Write failing tests** with a grid of `columns(z) = 2 * 2**z`, `rows(z) = 2**z`, `maxZoom: 6`, `tileSize: 256`:
  - `tileBounds` of `{z: 0, x: 0, y: 0}` is lon -180 to 0, lat 0 to 90; neighbours share edges exactly.
  - `zoomForDistance` is non-increasing in distance, `zoomForDistance(grid, 3.2)` is at most 2, `zoomForDistance(grid, 1.01)` is at least 4, and it never exceeds `maxZoom`.
  - `visibleTiles`: a camera over `latLonToVector3(0, 0, 3)` includes the tile containing (0, 0) and excludes the tile containing (0, 180); a camera at lon 179.9 includes tiles with `x = 0` and `x = columns - 1`; a camera over the north pole includes the whole top row.
  - `uvFromLatLon` agrees with `SphereGeometry`: for several lat/lon pairs, the vertex of a three `SphereGeometry` whose uv equals `uvFromLatLon(...)` lies at `latLonToVector3(...)` (tolerance 1e-3 on a fine sphere). This pins the texture-orientation question for the whole project.
- [ ] **Step 2:** Run `npm test -- tiles`; expect FAIL.
- [ ] **Step 3: Implement** the functions with the signatures above.
- [ ] **Step 4:** Run `npm test -- tiles`; expect PASS.
- [ ] **Step 5: Commit** `feat: tile grid maths`.

---

### Task 6: Real imagery on the globe

**Files:**
- Create: `web/src/engine/imagery.ts`, `web/src/engine/imagery.test.ts`, `web/src/engine/tiledGlobe.ts`, `web/src/engine/tiledGlobe.test.ts`, and per the Task 3 decision either `tools/bake_global_image.py` with `tools/test_bake_global_image.py`, or nothing
- Modify: `web/src/engine/MarsScene.ts`, `web/src/engine/planet.ts` (shared lit tile material), `.gitignore` if the baked image is large

**Interfaces:**
- Produces in `imagery.ts`: `interface ImageryProvider extends TileGrid { tileUrl(z: number, x: number, y: number): string; readonly attribution: string }`, `class StaticImageryProvider` (one tile covering the globe: `columns = 1`, `rows = 1`, `maxZoom = 0`), `class WmtsImageryProvider` (constructor `{ template: string; maxZoom: number; tileSize: number; z0Columns: number; z0Rows: number; attribution: string }`, template placeholders `{z}`, `{x}`, `{y}`), `DEFAULT_IMAGERY: ImageryProvider | null` set from the Task 3 decision.
- Produces in `tiledGlobe.ts`: `type TileTextureLoader = (url: string, signal: AbortSignal) => Promise<Texture>` and `class TiledGlobe { constructor(provider: ImageryProvider, sun: SunUniform, load?: TileTextureLoader, opts?: { maxConcurrent?: number; maxTiles?: number }); readonly group: Group; update(cameraPosition: Vector3): void; readonly stats: { loaded: number; failed: number; pending: number }; dispose(): void }`. `tileGeometry(grid, id, segments)` builds a sphere patch from `tileBounds` with `latLonToVector3`.
- Consumes: Task 5 (`tiles.ts`).

- [ ] **Step 1: Write failing tests.**
  - `imagery.test.ts`: `WmtsImageryProvider.tileUrl(2, 3, 1)` substitutes the template; `StaticImageryProvider` has one column and one row.
  - `tiledGlobe.test.ts` (fake loader, no WebGL): `update` over (0, 0) requests the zoom 0 backdrop tiles plus visible tiles at `zoomForDistance`, and nothing facing away; never more than `maxConcurrent` loads in flight; a loader that rejects increments `stats.failed`, does not throw, and the URL is not requested again on later updates; after `dispose()` a late-resolving load is ignored and its texture is disposed; the loaded count never exceeds `maxTiles` (least recently used tile textures are disposed); `tileGeometry` corner vertices lie on the unit sphere at the tile bounds and two neighbouring tiles share edge vertices exactly.
- [ ] **Step 2:** Run `npm test -- imagery tiledGlobe`; expect FAIL.
- [ ] **Step 3: Implement.** Layered level of detail with no stitching: the zoom 0 tiles always sit over the procedural globe, and tiles at the zoom from `zoomForDistance` are drawn above them (own `renderOrder`, `polygonOffset`), fading in when loaded. The procedural globe stays underneath as the fallback. Tile material is lit with the shared `SunUniform` like the globe. If `DEFAULT_IMAGERY` is `null`, `MarsScene` creates no `TiledGlobe`. Add the baked-image script only if Task 3 chose `StaticImageryProvider`.
- [ ] **Step 4:** Run `npm test`; expect PASS.
- [ ] **Step 5: Wire `MarsScene`.** Create the `TiledGlobe` when `DEFAULT_IMAGERY` is set, add its group to the scene, call `update(camera.position)` each frame, dispose it in `dispose()`. Keep atmosphere, stars, `depthWrite` handling and flights as they are.
- [ ] **Step 6: Verify in the browser.** Orbit view shows real surface features aligned with the pins: Olympus Mons caldera under its pin, Jezero and Gale visible near theirs; no mirrored or rotated image; no seam at lon 0, 180 or the poles (rotate the globe to look at each). Block the tile host in Playwright (`route.abort`) and confirm the procedural globe renders with no console error beyond one warning per failed tile.
- [ ] **Step 7: Commit** `feat: tiled real imagery on the globe`.

---

### Task 7: Site pack format, loader and bake script

**Files:**
- Create: `web/src/engine/sitePack.ts`, `web/src/engine/sitePack.test.ts`, `tools/bake_site.py`, `tools/test_bake_site.py`, `tools/sites.json`, `web/public/sites/<id>/meta.json`, `height.bin.gz`, `image.webp`, `tint.webp` for the three ids
- Modify: `.gitignore`, root `README.md`

**Interfaces:**
- Produces: pack layout under `web/public/sites/<id>/`:
  - `meta.json`: `{ id; region: { lat0; lon0; latSpanDeg; lonSpanDeg }; heightSize: number; imageSize: number; heightMinM: number; heightMaxM: number; exaggeration: number; sources: { elevation: string; imagery: string; tint: string }; attribution: string[] }` (`lat0`, `lon0` are the region centre, `lonSpanDeg = latSpanDeg / cos(lat0)`).
  - `height.bin.gz`: gzip of `heightSize * heightSize` little-endian uint16, rows north to south, columns west to east, `value = round((h - heightMinM) / (heightMaxM - heightMinM) * 65535)`. If the budget needs it, apply horizontal delta encoding and record it in `meta.json` as `encoding: 'delta'`; otherwise omit.
  - `image.webp`: greyscale photo, `imageSize` square. `tint.webp`: small RGB crop of the global colour mosaic over the same region.
- Produces in `sitePack.ts`: `class SitePackError extends Error`, `parseMeta(json: unknown): SiteMeta` (throws `SitePackError` on any missing or inconsistent field), `decodeHeights(gz: Uint8Array, size: number): Promise<Uint16Array>` (uses `DecompressionStream('gzip')`; throws `SitePackError` if the byte length is not `size * size * 2`), `class SitePack { readonly meta: SiteMeta; heightAtMetres(latDeg: number, lonDeg: number): number | null; static load(id: string, fetchImpl?: typeof fetch): Promise<SitePack> }` (`heightAtMetres` is bilinear and returns `null` outside the region).
- Produces in Python: `region_bounds(lat: float, lon: float, region_km: float) -> dict`, `quantize_heights(heights_m: np.ndarray) -> tuple[np.ndarray, float, float]`, `check_budget(paths: list[str], limit_bytes: int) -> None` (raises `ValueError` naming the file), `bake_site(site_id: str, ...) -> None`. `tools/sites.json` lists per site: `regionKm`, `heightSize`, `imageSize`, `exaggeration`, and `elevation`, `imagery`, `tint` source lists in fallback order from Task 3.
- Consumes: `gazetteer.json` and the region sizes from Task 4, the source table from Task 3.

- [ ] **Step 1: Write failing tests.**
  - Python (`unittest`): `region_bounds(18.4, 77.5, 80)` gives `latSpanDeg` about 1.352 and `lonSpanDeg` about `1.352 / cos(18.4 deg)`; `quantize_heights` maps min to 0 and max to 65535 and returns the min and max; `check_budget` raises `ValueError` for a file over the limit and passes under it.
  - TS: build a synthetic 4×4 pack in the test (node `zlib` gzip). `decodeHeights` round-trips; a 3-byte payload throws `SitePackError`; `parseMeta` rejects missing `region`; `heightAtMetres` at the centre equals the interpolated value, at a cell midpoint is the mean of its four corners, outside the region is `null`; `SitePack.load` rejects with `SitePackError` for a 404 and for invalid gzip. A contract test requires, for each of the three ids, that `web/public/sites/<id>/` has all four files, `meta.json` parses, `heightSize` and `imageSize` are positive powers of two, and each pack is under 10 MB in total.
- [ ] **Step 2:** Run both suites; expect FAIL (the contract test fails until packs exist).
- [ ] **Step 3: Implement** `sitePack.ts` and `bake_site.py` (rasterio windowed reads, resampling to `heightSize` and `imageSize`, WebP via Pillow, gzip of the quantised heights, `check_budget` before finishing). The bake logs every source URL and resolution it actually used into `meta.json.sources`.
- [ ] **Step 4:** Run the unit tests; expect PASS except the contract test.
- [ ] **Step 5: Bake the three packs** with `python tools/bake_site.py <id>` for each site. Downloads can be large (the spike gives sizes); cache them under `tools/cache/` (ignored). Add the pack files and `tools/sites.json` to git by explicit path.
- [ ] **Step 6:** Run `npm test`; expect all PASS including the contract test. Open each `image.webp` and check that the feature is where the Gazetteer point is.
- [ ] **Step 7: Document** the bake steps and the source licences in the root `README.md`.
- [ ] **Step 8: Commit** `feat: site pack format, loader and baked packs`.

---

### Task 8: Real surface patches

**Files:**
- Create: `web/src/engine/realTerrain.ts`, `web/src/engine/realTerrain.test.ts`
- Modify: `web/src/engine/terrain.ts`, `web/src/engine/terrainMaterial.ts`, `web/src/engine/MarsScene.ts`

**Interfaces:**
- Modifies `TerrainPatch`: adds `heightAt(latDeg: number, lonDeg: number): number | null` (world units above `MARS_RADIUS`, exaggeration applied, `null` outside the region), `metersPerPixel: number | null` (imagery ground size, `null` for procedural), `textures?: { image: Texture; tint: Texture }`, `edgeFade: number` (fraction of the patch width faded at each edge; 0.22 for procedural, 0.12 for real). The procedural provider fills `heightAt` from its field and `metersPerPixel: null`.
- Produces in `realTerrain.ts`: `chooseTextureSize(native: number, maxTextureSize: number): number` (halves `native` until it is at most `maxTextureSize`), `class RealTerrainProvider implements TerrainProvider { constructor(opts?: { segments?: number; maxTextureSize?: number; load?: (id: string) => Promise<SitePack>; loadTexture?: (url: string, size: number) => Promise<Texture> }) }` (default `segments` 512), `class FallbackTerrainProvider implements TerrainProvider { constructor(primary: TerrainProvider, fallback: TerrainProvider) }` (on any primary error: `console.warn`, then the fallback patch).
- Consumes: Task 7 (`SitePack`), Task 4 (`Location.regionKm`).

- [ ] **Step 1: Write failing tests** (synthetic 8×8 pack, injected `load`):
  - `chooseTextureSize(4096, 2048)` is 2048; `chooseTextureSize(4096, 16384)` is 4096; `chooseTextureSize(4096, 1000)` is 512.
  - `RealTerrainProvider.getPatch` with `segments: 8`: vertex count is 81; every vertex lies at `MARS_RADIUS + exaggeration * height / (MARS_RADIUS_KM * 1000)` along its lat/lon direction (curvature kept); the centre vertex direction equals the location direction; `heightAt` matches the pack at the centre and is `null` outside; `metersPerPixel` equals `regionKm * 1000 / imageSize`.
  - `FallbackTerrainProvider`: when the primary rejects (a pack 404), the patch comes from the fallback and a warning is logged; when it resolves, the primary patch is returned.
- [ ] **Step 2:** Run `npm test -- realTerrain`; expect FAIL.
- [ ] **Step 3: Implement.** The vertex grid uses the same lat/lon placement as `ProceduralTerrainProvider`, with heights from `SitePack`. Material `createRealTerrainMaterial(sun, { image, tint }, edgeFade)`: grey from the photo, colour from the tint (tint luminance-normalised so it only supplies hue), gentle lighting because the photo has its own baked shadows (say so in a code comment), edge alpha fade using `edgeFade`. Mesh normals only. `MarsScene` default provider is `new FallbackTerrainProvider(new RealTerrainProvider({ maxTextureSize: renderer.capabilities.maxTextureSize }), new ProceduralTerrainProvider())`.
- [ ] **Step 4:** Run `npm test` and `npm run build`; expect PASS.
- [ ] **Step 5: Verify in the browser.** Descend into each site: Jezero shows the crater floor and delta, Gale shows the central mound, Olympus Mons shows the caldera and the escarpment; terrain edges fade into the globe; no hole or spike at the border. Rename one pack folder temporarily and confirm that site falls back to procedural with one console warning. Force a small texture limit (Playwright init script wrapping `getParameter(MAX_TEXTURE_SIZE)` to return 2048) and confirm the surface still renders.
- [ ] **Step 6: Commit** `feat: real surface patches with procedural fallback`.

---

### Task 9: Pan and zoom on the surface

**Files:**
- Create: `web/src/engine/surfaceNav.ts`, `web/src/engine/surfaceNav.test.ts`
- Modify: `web/src/engine/flight.ts`, `web/src/engine/flight.test.ts`, `web/src/engine/MarsScene.ts`, `web/src/components/MarsCanvas.tsx` if props change, `web/src/App.tsx`, `web/src/App.test.tsx`, `web/src/data/strings.ts`, `web/src/styles/app.css`

**Interfaces:**
- Produces in `surfaceNav.ts`:
  - `interface NavState { lat: number; lon: number; altitude: number }` (centre of the view in degrees; `altitude` is height above the ground at the centre in world units)
  - `interface NavLimits { lat0: number; lon0: number; halfLatDeg: number; halfLonDeg: number; minAltitude: number; maxAltitude: number }`
  - `initialNav(loc: Location): NavState` (centre at the location, `altitude = 0.55 * spanRad`, the existing `surfacePose` value)
  - `navLimits(loc: Location, patch: Pick<TerrainPatch, 'metersPerPixel' | 'edgeFade'>): NavLimits` (pan range is `±(0.5 - edgeFade - 0.03)` of the region; `maxAltitude = 1.5 * initial altitude`; `minAltitude = zoomFloorAltitude(metersPerPixel)`, or `initial / 3` when `metersPerPixel` is `null`)
  - `zoomFloorAltitude(metersPerPixel: number): number` (world units: one screen pixel at the camera-to-target distance equals `metersPerPixel`, using FOV 40 degrees and 1080 px; the camera-to-target distance is `altitude * sqrt(1 + (0.9 / 0.55)**2)`)
  - `panByPixels(s: NavState, limits: NavLimits, dxPx: number, dyPx: number, viewportHeightPx: number): NavState` (drag right moves the centre west, drag down moves it north; vertical movement is scaled by `1 / sin(pitch)` for the 0.55 over 0.9 tilt; result clamped)
  - `zoomBy(s: NavState, limits: NavLimits, factor: number): NavState` (altitude times `factor`, clamped)
  - `smoothNav(shown: NavState, target: NavState, dtS: number, reducedMotion: boolean): NavState` (exponential approach, immediate when reduced motion)
  - `poseForNav(s: NavState, groundHeight: number): Pose` (target on the ground at `s`, camera `altitude` above and `altitude * 0.9 / 0.55` toward the south)
  - `clipPlanes(cameraToTarget: number): { near: number; far: number }` (orbit values `0.01` and `200` above distance 1.6; below that `near = clamp(distance * 0.02, 1e-4, 0.01)` and `far = 8`)
- Modifies: `surfacePose(loc, centerHeight)` becomes `poseForNav(initialNav(loc), centerHeight)`, so a descent ends exactly on the initial navigation pose.
- Consumes: `TerrainPatch.heightAt`, `metersPerPixel`, `edgeFade` (Task 8).

- [ ] **Step 1: Write failing tests.**
  - `zoomFloorAltitude(80000 / 4096)` is about 0.00446 (about 15.1 km), and `zoomFloorAltitude(700000 / 4096)` is about 0.0390 (about 132 km).
  - `panByPixels`: 100 px right gives a smaller longitude and unchanged latitude; 100 px down gives a larger latitude; doubling `altitude` doubles the ground movement (compare angular change); a huge drag ends exactly at the limit, never beyond; a `viewportHeightPx` of 0 or a `NaN` delta returns the state unchanged.
  - `zoomBy`: stays within `[minAltitude, maxAltitude]` for factors 1e-6 and 1e6; `NaN` factor returns the state unchanged.
  - `smoothNav`: converges to the target without overshoot over repeated steps; returns the target immediately when `reducedMotion` is true.
  - `poseForNav(initialNav(loc), 0)` equals the old `surfacePose(loc, 0)` for each location (position and target); camera `position.length()` is above `MARS_RADIUS + groundHeight`.
  - `clipPlanes(3.2)` is `{ near: 0.01, far: 200 }`; `clipPlanes(0.0086)` has `near` of about `0.000172`; `near < cameraToTarget` always.
- [ ] **Step 2:** Run `npm test -- surfaceNav flight`; expect FAIL.
- [ ] **Step 3: Implement** `surfaceNav.ts` and the `surfacePose` change.
- [ ] **Step 4:** Run `npm test -- surfaceNav flight`; expect PASS.
- [ ] **Step 5: Integrate in `MarsScene`** (mode `surface` only; flights still ignore input). Hold `navTarget` and `navShown`. Pointer drag pans, `setPointerCapture` on drag start, two pointers pinch (ratio of distances becomes `zoomBy` factor), `wheel` zooms with `factor = exp(deltaY * 0.0015)` and `preventDefault`, a window `keydown` handles arrows (pan by 80 px equivalents) and `+`, `-`, `=` (zoom by 0.8 or 1.25), ignoring events with modifier keys or from text inputs. Each frame: `navShown = smoothNav(...)`, ground height from `patch.heightAt` (0 when `null`), camera and `controls.target` from `poseForNav`, camera `up` from the surface frame at the nav centre, and `camera.near` and `camera.far` from `clipPlanes` followed by `updateProjectionMatrix`. `ascend()` flies up from the panned pose (it already starts from `currentPose()`). Orbit-view picking and controls are unchanged. Confirm the canvas has `touch-action: none` while on the surface.
- [ ] **Step 6: Interface.** Add `STRINGS.surfaceHint` ("Drag to move. Scroll or pinch to zoom.") shown in the surface phase only, placed so it does not overlap the dossier or Back button at 390 and 1440 px; test in `App.test.tsx` that it appears in `surface` and not in `orbit` or `descending`.
- [ ] **Step 7: Verify in the browser** (Playwright, 1440×900 and 390×844): at each site drag moves the terrain with the pointer (a feature under the cursor stays under the cursor within a few pixels), wheel and pinch zoom between the limits, arrow keys and `+`/`-` work, panning stops at the region edge, zooming in to the floor shows no clipped terrain, Back from a panned and zoomed view returns smoothly to orbit above the site, and with `prefers-reduced-motion` the view moves without easing.
- [ ] **Step 8:** Run `npm test` and `npm run build`; expect PASS. **Commit** `feat: pan and zoom on the surface`.

---

### Task 10: Credits, docs and final check

**Files:**
- Create: `web/src/data/credits.ts`, `web/src/data/credits.test.ts`, `web/src/components/Credits.tsx`
- Modify: `web/src/App.tsx`, `web/src/App.test.tsx`, `web/src/data/strings.ts`, `web/src/styles/app.css`, `README.md`, `web/README.md`

**Interfaces:**
- Produces: `CREDITS: { globe: string; sites: Record<string, string> }` in `credits.ts`, text taken verbatim from the Task 3 licence findings. `Credits({ lines }: { lines: string[] })` renders a small footer.

- [ ] **Step 1: Write failing tests.** `credits.test.ts`: every `LOCATIONS` id has a non-empty entry in `CREDITS.sites`, and `CREDITS.globe` is non-empty. `App.test.tsx`: in orbit the globe credit shows; on the surface of `jezero` its site credit shows; the footer never overlaps the place list at 390 px (checked in Step 4).
- [ ] **Step 2:** Run `npm test`; expect FAIL. Implement. Run again; expect PASS.
- [ ] **Step 3: Docs.** Replace the Vite boilerplate in `web/README.md` with a pointer to the root `README.md`. Update the root `README.md`: data sources, how to refresh `gazetteer.json`, how to bake packs, licences, and the known limits (zoom range about 3 times below the starting view, big places such as Olympus Mons are softer).
- [ ] **Step 4: Final browser check** at 1440×900 and 390×844, covering the design's checks: pin over each feature, no rotated or mirrored texture, no seam at lon 0, 180 or the poles, drag, wheel, pinch and keyboard on all three sites, Back from every state, tile host blocked gives the procedural globe, a missing pack gives the procedural surface, reduced motion on and off, credits visible without overlap.
- [ ] **Step 5:** Run `npm test` and `npm run build`, run the Python tests, and measure each pack's size against the budget; expect all PASS.
- [ ] **Step 6: Commit** `feat: credits and documentation for real data`.
