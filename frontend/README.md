# Frontend

React + TypeScript + Vite.

## Getting started

```bash
cd frontend
npm install
npm run dev        # http://localhost:5173
```

## Scripts

| Command           | Description                      |
| ----------------- | -------------------------------- |
| `npm run dev`     | Start dev server with HMR        |
| `npm run build`   | Type-check and build to `dist/`  |
| `npm run preview` | Preview the production build     |
| `npm run lint`    | Lint with oxlint                 |

## Real site data

The map has four nested levels; the finest one covering a spot wins. Seams are feathered.

| Level | Elevation | Image |
|---|---|---|
| Core (pipeline bbox 18.40–18.52° N, 77.22–77.48° E) | USGS Mars 2020 TRN **HiRISE DTM 1 m**, sampled at 10 m | **HiRISE orthomosaic 25 cm**: ~3.5 m overview + 1 m tiles loaded when you zoom in (down to the 50 m scale) |
| Region (≈30 × 30 km) | USGS Mars 2020 TRN **CTX DTM 20 m**, sampled at 50 m | **Global CTX mosaic 6 m** (Robbins et al. 2023) |
| Wide (≈120 × 120 km, 17.38–19.42° N, 76.44–78.58° E) | **HRSC–MOLA blended DEM 200 m** | Global CTX mosaic, 24 m overview |
| Outer ring (≈700 × 700 km, 12.4–24.4° N, 71.2–83.8° E) | HRSC–MOLA DEM averaged to 1.5 km | Global CTX mosaic, 96 m overview; mosaic gaps inpainted + DEM relief shading |

Images are luminance tinted with a Mars colour ramp, not true colour.

| Other | Source |
|---|---|
| Place names | IAU via the USGS Gazetteer of Planetary Nomenclature |
| Rover | Perseverance traverse + waypoints, NASA/JPL MMGIS |
| Space weather | NASA CCMC **DONKI**, fetched live in the browser (snapshot fallback), risk rule from `pipeline/sources/donki.py` |
| Suit limits & route cost | `config.yaml` / `costmap.py` → walking limit 20°, no-go 30°, EVA 6 h, cost 1 + 2·(slope/20°)² |
| Sun position | NASA GISS Mars24 algorithm |
| Cosmic-ray dose | Curiosity RAD, Hassler et al. 2014 (0.64 mSv/day), unverified |

**Position accuracy.** The Mars 2020 TRN products (co-registered to HiRISE, used for the rover's
navigation) are the reference. The build measures the other sources against them and writes the
results to `public/sitepack/meta.json → checks`:

- Robbins CTX mosaic is offset by about −120 m E / +162 m S (cross-correlation at 5 sites, r 0.73–0.91), corrected.
- HRSC–MOLA DEM is shifted onto the CTX DTM (about 100 m; mean absolute difference 12.9 m).
- Perseverance's 708 waypoint elevations vs the DEM: median difference 0.1 m.

The files live in `public/sitepack/` (~33 MB, of which 14 MB are the 406 HiRISE tiles). Rebuild them with:

```bash
npm run sitepack   # ~12 min, downloads only the needed parts of the GeoTIFFs (retries flaky requests)
```

## Route planning

**Plan route** → click a start (A) and a destination (B). A least-cost route is computed on the real
DEM (A*, 8-connected; no-go slopes blocked), the camera flies to it, and a panel shows:
- distance
- time (assumes 2 km/h on flat ground, slowed by the cost model)
- round trip against the 6 h EVA limit
- climb and descent
- slopes
- GCR dose
- elevation profile (hover to find the spot on the map)

Give the route a **name** and **notes**, then **Save route**. Saved routes are kept in this browser
and listed under **Saved (n)** next to the Plan route button. The panel's **–** button minimises it
to a small chip and keeps the route on the map. **Discard** removes the route.

## Structure

```
src/
  components/
    map/          three.js terrain map (MapScene.ts) + full-screen React wrapper (TerrainMap.tsx)
    layers/       Layers button + popover, details for each layer
    route/        route panel: metrics + elevation profile
    ProbeCard.tsx readout for the spot under the cursor
  lib/          site pack loading, terrain derivation (worker), route planner, Mars time, DONKI, radiation
  pages/        HomePage: full-screen map + overlays
  styles/       global CSS and design tokens
scripts/build-sitepack.mjs   builds public/sitepack from the real sources
```

### Map controls

| | Trackpad / mouse | Touch | Keyboard |
|---|---|---|---|
| Tilt 2D ↔ 3D | two-finger scroll up/down, mouse wheel | two-finger swipe up/down | PageUp / PageDown |
| Rotate | two-finger scroll left/right, shift + wheel, right-drag | two-finger twist | Q / E, N = north-up |
| Zoom | pinch | pinch | + / − |
| Move | drag | one-finger drag | arrows |

Buttons on the right do the same (2D/3D, rotate, compass = face north, zoom).
The view is clamped to the data area. Hover or tap shows elevation, slope and dose at that spot.
Shadows are cast only when the **Sunlight & shadows** layer is on (real sun angle); otherwise the light is soft and even.



Imports can use the `@/` alias for `src/` (e.g. `import X from '@/components/X'`).

Requests to `/api/*` are proxied to the backend in dev (`VITE_API_TARGET`, default `http://localhost:8000`).
