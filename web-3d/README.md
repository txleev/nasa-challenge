# Submarsive globe prototype (`web-3d/`)

The first prototype: a three.js globe with three fixed site packs. The current app is `pipeline_web/` (see the [root README](../README.md)); its globe landing page was taken from here. Kept for reference. Paths below are relative to the repository root; commands in "Run it" run inside `web-3d/`.

A browser prototype of Mars as a 3D globe. It opens on a close-up of Mars in a deep sky (stars, distant galaxies, nebulae, the odd falling star and thin water-ice clouds over the planet; all of that is scenery, not data). Three named places sit on it (Olympus Mons, Jezero and Gale). Pick one, from a pin on the globe or from the list, and the camera descends from orbit to a surface view with a title card and a short dossier. Escape or the back button returns you to orbit.

The globe shows the real Viking colour map. Each place has one fixed map of real photo and elevation data (see "Real Mars data"). On the surface you can pan, zoom and turn: drag or arrow keys to move, scroll wheel, pinch or `+` / `-` to zoom, right-drag, Shift-drag, a two-finger twist or `Q` / `E` to turn. The map can be shown as a photo or coloured by elevation. A scale bar and the coordinates and real altitude under the cursor sit in the bottom bar. "Plan a route" opens the route planner: click the ground to place points, pick how the route is travelled (astronaut on foot, crewed rover, Perseverance-style rover), and each leg is routed over the real terrain around slopes too steep for that mode (A* on travel time over a height grid, `web-3d/src/engine/routing.ts`). The planner shows distance over the ground, time on the move with a sol count, climb, descent, the steepest slope and each leg. Speeds and slope limits are stated estimates, not mission figures. In orbit the same corner shows the scale and the coordinates and elevation under the cursor, from a 0.25 degree global elevation map (`web-3d/public/mars-elevation.*`, baked by `tools/bake_global_elevation.py`). You can pan out across the whole outer ring, not just the sharp site map. If a site's data cannot load, the app falls back to an invented (procedural) surface and logs one console warning.

## Run it

```sh
cd web-3d
npm install
npm run dev      # http://localhost:5173
npm test         # Vitest
npm run build    # type-check and production build
```

No backend, and no requests to other sites at runtime: fonts, the globe picture and the site packs are all served from `web-3d/public/`.

## How it is put together

- `web-3d/src/App.tsx` wires a small state machine (`lib/viewMachine.ts`) to the interface: orbit, descending, surface, ascending.
- `web-3d/src/engine/MarsScene.ts` owns the canvas (three.js): globe, atmosphere, stars, pins, picking, camera flights, terrain patch. React talks to it through `components/MarsCanvas.tsx`.
- `engine/flight.ts`, `engine/terrain.ts`, `engine/surfaceNav.ts` (pan and zoom maths), `engine/sitePack.ts` (pack format and loader), `engine/tiles.ts` and `engine/realTerrain.ts` are plain TypeScript with unit tests; they need no WebGL.
- Place names, coordinates and facts are in `data/locations.ts` (draft copy, verify before sharing). All other user-facing text is in `data/strings.ts`.
- Without WebGL the app shows a notice and the place list and dossiers still work.

In development the scene is exposed as `window.__mars` (for example `__mars.projectPin('gale')`) to help with browser testing. It is not present in production builds.

## Real Mars data

The data is baked once, offline, and committed. Nothing in the browser talks to NASA or USGS.

- **Globe picture**, `web-3d/public/mars-8k.jpg` (8192 x 4096, 8 MB): the Viking MDIM 2.1 colour mosaic, stitched from NASA Trek zoom 4 tiles by `tools/bake_global_image.py`.
- **Site packs**, `web-3d/public/sites/<id>/` for `olympus-mons`, `jezero` and `gale`: `height.bin.gz` (16-bit elevation grid), `image.webp` (greyscale photo), `tint.webp` (small colour crop) and `meta.json` (region, height range, the sources actually used, attribution). The format is documented in `web-3d/src/engine/sitePack.ts`. Each pack stays under 10 MB; the bake fails if it does not.
- **Coordinates**: `web-3d/src/data/gazetteer.json`, from the USGS Gazetteer of Planetary Nomenclature (`tools/fetch_locations.py`). Jezero uses an `anchor` (the centre of its map) instead of the crater centre; the reason is in `data/locations.ts`.

Rebuild (needs Python 3.12 and network access; downloads are cached in the git-ignored `tools/cache/`):

```sh
python3.12 -m venv .venv && .venv/bin/pip install -r tools/requirements.txt
.venv/bin/python -I tools/fetch_locations.py        # Gazetteer coordinates
.venv/bin/python -I tools/bake_global_image.py      # globe picture
for id in olympus-mons jezero gale; do .venv/bin/python -I tools/bake_site.py $id; done
.venv/bin/python -m unittest tools.test_bake_site tools.test_bake_global_image tools.test_fetch_locations   # Python tests
```

Sources and sizes are listed in `tools/sites.json`; what each pack actually used is recorded in its `meta.json`. What was checked, and the failures met on the way, is in `docs/superpowers/specs/2026-11-14-real-mars-data-spike.md`.

| Layer | Source | Resolution baked |
|---|---|---|
| Olympus Mons photo | MRO CTX mosaics MC08 + MC09, Robbins (USGS Astrogeology) | 100 m native, 171 m/px |
| Olympus Mons, Gale elevation | HRSC-MOLA blended DEM v2, 200 m (USGS Astrogeology) | 342 m/px and 195 m/px |
| Gale photo | MRO CTX mosaic MC23, Robbins | 100 m native, 98 m/px |
| Jezero photo and elevation | Mars 2020 terrain-relative-navigation CTX orthomosaic (6 m) and DTM (20 m) | 7.3 m/px and 14.6 m/px |
| Colour (globe and tint) | Viking MDIM 2.1 colour mosaic via NASA Trek | 2.6 km/px globe, tint 117 m/px (Jezero) to 2.7 km/px (Olympus Mons) |

Finer data exists for Jezero and Gale (HiRISE, 1 m) but covers only part of the map, so it is not used.

**Licences are not settled.** No licence text was read for any product. USGS and NASA products are generally US government works, but the Robbins CTX mosaics carry a citation request, and other Mars datasets (HRSC terrain models) are published under CC BY-SA. The attribution lines are in each `meta.json`. Someone qualified must confirm the terms before the prototype leaves the team.

## Surface data and its limits

`engine/terrain.ts` defines the `TerrainProvider` seam. The app uses `RealTerrainProvider` (builds a patch from a site pack, vertices on the planet so curvature is right) and falls back to `ProceduralTerrainProvider` when a pack is missing or invalid. To add a place: add it to `data/locations.ts` and `tools/sites.json`, run `tools/bake_site.py <id>`, and commit the pack.

- **One fixed map per place.** Detail is the region width divided by the map's pixels: about 7.3 m/px photo at Jezero (30 km), 98 m/px at Gale (200 km) and 171 m/px at Olympus Mons (700 km). Heights are coarser (15 m, 195 m and 342 m per pixel). Big places are softer.
- **Zoom** goes down to a quarter of the altitude where one screen pixel meets one photo pixel, so the closest views are soft (nothing invented is added), and out to 8 times the starting altitude, far enough to see the planet's curve against space.
- **Outer rings.** Each site also has up to three coarser, wider maps around it (`<id>-ring`, `<id>-ring2`, `<id>-ring3` in `tools/sites.json` and `web-3d/public/sites/`, innermost first, each wider than the last), from the HRSC-MOLA DEM and a CTX mosaic or the Viking mosaic, so relief carries on beyond the site map and the sharpness drops in steps rather than all at once. Jezero has two: 160 km of CTX at about 20 m per pixel, then 800 km of CTX at about 195 m per pixel. Each ring is shaped to stay just under the map inside it, so the sharper map is always on top and never clips. A recipe's `flattenKm` evens out large-scale brightness differences between the mosaic's frames. A site without rings still works.
- Heights are exaggerated (Jezero 4 times, Gale 3, Olympus Mons 2.5, set per site in `tools/sites.json` and each `meta.json`; the ring follows its site) because real relief is hard to see at this scale. Exaggeration is read at load time, so changing it needs no rebake.
- The photos carry their own shadows, so lighting on them is deliberately gentle.
- Panning stops short of the outer ring's edge; beyond it only the globe imagery is left. Without a ring it stops at the site map.
- Altitudes are real heights above the Mars datum (not exaggerated). The route line is drawn on top of the terrain, so it stays visible behind hills.
- Olympus Mons: the pin is at the Gazetteer centre of the edifice, which is about 35 km west and 20 km north of the summit caldera. There is a faint brightness seam in the photo at 225 degrees east where two CTX mosaics meet.

## Design

The spec and the implementation plan are in `docs/superpowers/`.
