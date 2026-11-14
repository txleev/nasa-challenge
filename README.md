# Areography

A browser prototype of Mars as a 3D globe. Six named places sit on it. Pick one, from a pin on the globe or from the list, and the camera descends from orbit to a surface view with a title card and a short dossier. Escape or the back button returns you to orbit.

The surface terrain is procedural for now. It is fed through a `TerrainProvider` interface so real NASA and USGS data can replace it later without touching the interface.

## Run it

```sh
cd web
npm install
npm run dev      # http://localhost:5173
npm test         # Vitest
npm run build    # type-check and production build
```

No backend and no network calls at runtime; fonts are bundled.

## How it is put together

- `web/src/App.tsx` wires a small state machine (`lib/viewMachine.ts`) to the interface: orbit, descending, surface, ascending.
- `web/src/engine/MarsScene.ts` owns the canvas (three.js): globe, atmosphere, stars, pins, picking, camera flights, terrain patch. React talks to it through `components/MarsCanvas.tsx`.
- `engine/flight.ts` and `engine/terrain.ts` are plain TypeScript with unit tests; they need no WebGL.
- Place names, coordinates and facts are in `data/locations.ts` (draft copy, verify before sharing). All other user-facing text is in `data/strings.ts`.
- Without WebGL the app shows a notice and the place list and dossiers still work.

In development the scene is exposed as `window.__mars` (for example `__mars.projectPin('gale')`) to help with browser testing. It is not present in production builds.

## Where real data plugs in

Implement `TerrainProvider` (`engine/terrain.ts`): `getPatch(loc)` returns a geometry whose vertices already sit on the planet in world space, plus the height at the location's centre. Pass it as the `terrain` option when constructing `MarsScene`. Dataset names and licences must be checked when that work starts. A Python (FastAPI) service for proxying and caching tiles would sit next to `web/` as `api/`.

## Design

The spec and the implementation plan are in `docs/superpowers/`.
