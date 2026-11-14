# Areography Mars Explorer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A browser prototype of a 3D Mars globe with six named places; picking one flies the camera down to a procedural terrain patch with a title card and dossier.

**Architecture:** React owns the interface (place list, title card, dossier, letterbox). An imperative three.js `MarsScene` class owns the canvas. View state is a pure reducer. Camera flights and terrain are pure TypeScript modules, so they are unit-tested without WebGL. Terrain comes through a `TerrainProvider` interface so real NASA data can replace the procedural patch later.

**Tech Stack:** Vite, React, TypeScript (TSX), three.js (with its `OrbitControls`), Vitest, Testing Library, `@fontsource` fonts. No backend.

**Spec:** `docs/superpowers/specs/2026-11-14-mars-explorer-design.md`

## Global Constraints

- Frontend in `web/`; no Python/FastAPI in this plan (spec: joins later as `api/`).
- No network calls at runtime; fonts bundled via `@fontsource` (Young Serif for place names, Atkinson Hyperlegible Next for everything else).
- Palette tokens: Twilight `#0C1822` (background), Basalt `#1B2B38` (panels, letterbox), Frost `#DDE7EC` (text), Dust `#C99A6B` (secondary text), Regolith `#A8482F` (planet surface only), Halo `#8FCBEA` (pins, focus ring, atmosphere rim).
- Sentence case. No all-caps labels, no numbered markers, no monospace data labels, no middle-dot strings.
- Works down to 390 px width; keyboard focus always visible; `prefers-reduced-motion` respected (flights become instant cuts).
- Flight duration 2 to 3.5 s. All user-facing strings live in `web/src/data/strings.ts`.
- Mars radius is 1 world unit (`MARS_RADIUS`). Longitude is east-positive.
- Commits are local only. Run `git init` in Task 1 (the folder is not a repository yet). Do not push.

## Review Focus

- Back or select pressed mid-flight must never leave the app stuck (Tasks 3 and 4).
- A camera flight between opposite sides of the planet must not produce NaN or cut through Mars (Task 4).
- A drag that ends over a pin is a drag, not a pick (Tasks 4 and 8).
- No WebGL: the app says so and the place list and dossier still work (Tasks 6 and 7).
- Reduced motion: descent and return finish instantly, and the app still reaches the right state (Tasks 4 and 9).

## File Structure

```
web/
  index.html, vite.config.ts, tsconfig*.json, package.json
  src/
    main.tsx                      mount, font imports, StrictMode
    App.tsx                       view reducer wiring, Escape key, layout
    data/locations.ts             Location type, six LOCATIONS, getLocation
    data/strings.ts               every user-facing string
    lib/geo.ts                    latLonToVector3, surfaceFrame, formatCoords
    lib/webgl.ts                  hasWebGL
    lib/viewMachine.ts            viewReducer, INITIAL_VIEW
    engine/constants.ts           MARS_RADIUS
    engine/flight.ts              Pose, poses, Flight, sampleFlight, durations, isClick
    engine/terrain.ts             heightField, TerrainProvider, ProceduralTerrainProvider
    engine/planet.ts              globe material, atmosphere, stars
    engine/MarsScene.ts           canvas owner: render loop, pins, picking, flights, patch
    components/MarsCanvas.tsx     React bridge to MarsScene
    components/PlaceList.tsx, TitleCard.tsx, Dossier.tsx, Letterbox.tsx, Fallback.tsx
    hooks/useReducedMotion.ts
    styles/tokens.css, app.css
```

---

### Task 1: Scaffold the project

**Files:**
- Create: `web/` (Vite react-ts template), `web/vitest.config.ts`, `web/src/styles/tokens.css`, `web/src/smoke.test.ts`, `.gitignore`

**Interfaces:**
- Produces: `npm run dev`, `npm test` (Vitest, jsdom, globals on, setup file importing `@testing-library/jest-dom/vitest`), `npm run build`.

- [ ] **Step 1:** In the repo root run `git init`, then `npm create vite@latest web -- --template react-ts`. If it prompts, choose React + TypeScript (no React Compiler, no rolldown experiments). Then `cd web && npm install`.
- [ ] **Step 2:** `npm install three @fontsource/young-serif @fontsource/atkinson-hyperlegible-next` and `npm install -D @types/three vitest jsdom @testing-library/react @testing-library/user-event @testing-library/jest-dom`. If `@fontsource/atkinson-hyperlegible-next` does not exist, use `@fontsource/atkinson-hyperlegible` and note it in the commit message.
- [ ] **Step 3:** Delete the template's demo content (`App.css`, assets, counter). Put the six palette tokens from Global Constraints into `src/styles/tokens.css` as CSS custom properties (`--twilight`, `--basalt`, `--frost`, `--dust`, `--regolith`, `--halo`); body background `--twilight`, text `--frost`, `font-family` Atkinson Hyperlegible Next. Import fonts and `tokens.css` in `main.tsx`.
- [ ] **Step 4:** Add `vitest.config.ts` (environment `jsdom`, `globals: true`, `setupFiles` for jest-dom) and the script `"test": "vitest run"`. Add `.gitignore` (`node_modules`, `dist`).
- [ ] **Step 5:** Write `src/smoke.test.ts`: `it('runs', () => expect(1 + 1).toBe(2))`. Run `npm test` and expect 1 passed. Run `npm run build` and expect it to succeed.
- [ ] **Step 6:** Commit: `git add -A && git commit -m "chore: scaffold web app"`.

---

### Task 2: Locations, strings and globe maths

**Files:**
- Create: `web/src/data/locations.ts`, `web/src/data/strings.ts`, `web/src/lib/geo.ts`, `web/src/engine/constants.ts`
- Test: `web/src/data/locations.test.ts`, `web/src/lib/geo.test.ts`

**Interfaces:**
- Produces:
  - `MARS_RADIUS = 1` (`engine/constants.ts`)
  - `type FeatureKind = 'volcano' | 'canyon' | 'crater' | 'basin'`
  - `interface Location { id: string; name: string; kind: FeatureKind; lat: number; lon: number; spanDeg: number; tagline: string; facts: { label: string; value: string }[] }`
  - `LOCATIONS: readonly Location[]`, `getLocation(id: string): Location | undefined`
  - `STRINGS` object (keys listed in Step 3)
  - `latLonToVector3(latDeg: number, lonDeg: number, radius: number): THREE.Vector3`
  - `surfaceFrame(latDeg: number, lonDeg: number): { up: Vector3; east: Vector3; north: Vector3 }`
  - `formatCoords(latDeg: number, lonDeg: number): string`

- [ ] **Step 1: Write the failing tests.**

```ts
// geo.test.ts
it('maps lat/lon to axes', () => {
  expect(latLonToVector3(0, 0, 1)).toBeCloseToVec(new Vector3(1, 0, 0))   // helper: per-component toBeCloseTo
  expect(latLonToVector3(90, 0, 1)).toBeCloseToVec(new Vector3(0, 1, 0))
  expect(latLonToVector3(0, 90, 1)).toBeCloseToVec(new Vector3(0, 0, -1))
  expect(latLonToVector3(18.65, -133.8, 3.5).length()).toBeCloseTo(3.5)
})
it('surfaceFrame is orthonormal with east x north = up', () => {
  const f = surfaceFrame(18.65, -133.8)
  expect(f.up.dot(f.east)).toBeCloseTo(0); expect(f.up.dot(f.north)).toBeCloseTo(0)
  expect(f.east.clone().cross(f.north)).toBeCloseToVec(f.up)
})
it('formats coordinates', () => {
  expect(formatCoords(18.65, -133.8)).toBe('18.65° N, 133.80° W')
  expect(formatCoords(-14, -59)).toBe('14.00° S, 59.00° W')
})
// locations.test.ts
it('has six valid, uniquely identified locations', () => {
  expect(LOCATIONS).toHaveLength(6)
  expect(new Set(LOCATIONS.map(l => l.id)).size).toBe(6)
  for (const l of LOCATIONS) {
    expect(Math.abs(l.lat)).toBeLessThanOrEqual(90); expect(Math.abs(l.lon)).toBeLessThanOrEqual(180)
    expect(l.spanDeg).toBeGreaterThan(0); expect(l.facts.length).toBeGreaterThanOrEqual(2)
  }
  expect(getLocation('jezero')?.name).toBe('Jezero Crater')
  expect(getLocation('nope')).toBeUndefined()
})
```

- [ ] **Step 2:** Run `npm test` in `web/`; expect FAIL (modules missing).
- [ ] **Step 3: Implement.** `latLonToVector3`: `x = r cosφ cosλ`, `y = r sinφ`, `z = -r cosφ sinλ`. `surfaceFrame`: `up` = unit position, `north` = derivative toward the pole, `east = north × up` negated as needed so that `east × north = up`. `formatCoords` uses `toFixed(2)` with N/S and E/W suffixes. `LOCATIONS` uses the ids, names, kinds, lat, lon and span from the spec's Locations table. Taglines and facts (author's copy, to be verified before sharing):

| id | tagline | facts |
|---|---|---|
| olympus-mons | The tallest volcano known in the solar system. | Height: about 22 km. Width: about 600 km. |
| valles-marineris | A canyon system that would span a continent. | Length: about 4,000 km. Depth: up to 7 km. |
| jezero | An ancient lake bed with a river delta. | Diameter: about 45 km. Visit: Perseverance landed here in February 2021. |
| gale | A crater with a mountain at its center. | Diameter: about 154 km. Visit: Curiosity landed here in August 2012. |
| hellas | One of the largest impact basins in the solar system. | Width: about 2,300 km. Depth: about 7 km. |
| elysium-mons | The main peak of the Elysium volcanic region. | Height: about 12 km. Width: about 240 km. |

`STRINGS` keys: `appName` "Areography", `hint` "Drag to turn. Pick a place.", `listLabel` "Places on Mars", `back` "Back to orbit", `noWebGL` "3D view unavailable. Your browser could not start WebGL, so places are shown as a list.", `factsHeading` "Key facts".
- [ ] **Step 4:** Run `npm test`; expect all pass.
- [ ] **Step 5:** Commit: `git add -A && git commit -m "feat: locations, strings, globe maths"`.

---

### Task 3: View state machine

**Files:**
- Create: `web/src/lib/viewMachine.ts`
- Test: `web/src/lib/viewMachine.test.ts`

**Interfaces:**
- Produces:
  - `type ViewState = { phase: 'orbit' } | { phase: 'descending' | 'surface' | 'ascending'; id: string }`
  - `type ViewAction = { type: 'select'; id: string } | { type: 'back' } | { type: 'flightDone' }`
  - `INITIAL_VIEW: ViewState` (`{ phase: 'orbit' }`)
  - `viewReducer(state: ViewState, action: ViewAction): ViewState`

- [ ] **Step 1: Write the failing tests.**

```ts
const d = (id='jezero') => ({ phase: 'descending', id } as const)
it.each([
  [{phase:'orbit'}, {type:'select', id:'jezero'}, d()],
  [d(), {type:'flightDone'}, {phase:'surface', id:'jezero'}],
  [{phase:'surface', id:'jezero'}, {type:'back'}, {phase:'ascending', id:'jezero'}],
  [{phase:'ascending', id:'jezero'}, {type:'flightDone'}, {phase:'orbit'}],
  [d(), {type:'back'}, {phase:'ascending', id:'jezero'}],                    // reverse mid-descent
  [{phase:'ascending', id:'jezero'}, {type:'select', id:'gale'}, d('gale')], // retarget mid-ascent
])('transitions', (s, a, expected) => expect(viewReducer(s, a)).toEqual(expected))
it('ignores actions that make no sense in a phase (same object returned)', () => {
  const s = d(); expect(viewReducer(s, {type:'select', id:'gale'})).toBe(s)
  const o = INITIAL_VIEW; expect(viewReducer(o, {type:'back'})).toBe(o); expect(viewReducer(o, {type:'flightDone'})).toBe(o)
  const f = {phase:'surface', id:'jezero'} as const; expect(viewReducer(f, {type:'select', id:'gale'})).toBe(f)
})
it('never yields an invalid state for any state x action', () => { /* all 4 phases x 3 actions: result.phase in the union, and id present iff phase !== 'orbit' */ })
```

- [ ] **Step 2:** Run `npm test -- viewMachine`; expect FAIL.
- [ ] **Step 3:** Implement `viewReducer` as a switch on `state.phase`, returning the same `state` object for ignored actions.
- [ ] **Step 4:** Run `npm test -- viewMachine`; expect PASS.
- [ ] **Step 5:** Commit: `git add -A && git commit -m "feat: view state machine"`.

---

### Task 4: Camera flights

**Files:**
- Create: `web/src/engine/flight.ts`
- Test: `web/src/engine/flight.test.ts`

**Interfaces:**
- Consumes: `Location`, `LOCATIONS`, `latLonToVector3`, `surfaceFrame`, `MARS_RADIUS`.
- Produces:
  - `interface Pose { position: Vector3; target: Vector3 }`
  - `DEFAULT_ORBIT_POSE: Pose` (camera at distance 3.2 from the center, looking at the origin)
  - `orbitPoseAbove(loc: Location): Pose` (distance 3.2 along the location's up, looking at the origin)
  - `surfacePose(loc: Location, centerHeight: number): Pose` (target = the location at `MARS_RADIUS + centerHeight`; camera behind it toward the south and above it, with `back` and `altitude` proportional to `spanDeg` in radians, `back ≈ 0.9 × span`, `altitude ≈ 0.55 × span`)
  - `flightDuration(spanDeg: number, reducedMotion: boolean): number` (0 when reduced, else clamped to 2 to 3.5 s and growing with span)
  - `interface Flight { from: Pose; to: Pose; duration: number }`
  - `createFlight(from: Pose, to: Pose, duration: number): Flight`
  - `sampleFlight(flight: Flight, elapsedS: number): { pose: Pose; done: boolean }`
  - `isClick(down: {x: number; y: number}, up: {x: number; y: number}, thresholdPx?: number): boolean` (default 5)

- [ ] **Step 1: Write the failing tests.**

```ts
it('starts at from, ends at to, done only at the end', () => {
  const f = createFlight(DEFAULT_ORBIT_POSE, surfacePose(JEZERO, 0.01), 3)
  expect(sampleFlight(f, 0).pose.position).toBeCloseToVec(f.from.position)
  expect(sampleFlight(f, 1.5).done).toBe(false)
  const end = sampleFlight(f, 3); expect(end.done).toBe(true); expect(end.pose.position).toBeCloseToVec(f.to.position)
})
it('zero duration is an instant cut', () => {
  const f = createFlight(DEFAULT_ORBIT_POSE, surfacePose(JEZERO, 0), 0)
  expect(sampleFlight(f, 0)).toMatchObject({ done: true })
})
it('never dips inside Mars, for every location, sampled every 5%', () => { /* position.length() > MARS_RADIUS * 1.02 */ })
it('survives opposite sides: from (0,0,-3) to (0,0,3) is finite and above the surface', () => { /* all samples finite, length > 1.02 */ })
it('retargeting from a mid-flight pose starts exactly there', () => {
  const mid = sampleFlight(createFlight(DEFAULT_ORBIT_POSE, surfacePose(JEZERO, 0), 3), 1.2).pose
  expect(sampleFlight(createFlight(mid, DEFAULT_ORBIT_POSE, 3), 0).pose.position).toBeCloseToVec(mid.position)
})
it('durations', () => {
  for (const l of LOCATIONS) { const t = flightDuration(l.spanDeg, false); expect(t).toBeGreaterThanOrEqual(2); expect(t).toBeLessThanOrEqual(3.5) }
  expect(flightDuration(28, true)).toBe(0)
})
it('surfacePose camera is above the surface and looks at the target', () => { /* position.length() > MARS_RADIUS for every location */ })
it('isClick', () => {
  expect(isClick({x:10,y:10},{x:12,y:11})).toBe(true)
  expect(isClick({x:10,y:10},{x:40,y:10})).toBe(false)
})
```

- [ ] **Step 2:** Run `npm test -- flight`; expect FAIL.
- [ ] **Step 3:** Implement. In `sampleFlight`, ease progress with ease-in-out cubic, rotate the camera direction along the great circle between the two directions, move the camera distance on a log scale, and lerp the target. When the two directions are within a small epsilon of opposite, choose a fixed perpendicular rotation axis (world up, or world X if that is parallel) instead of the undefined cross product. When `duration <= 0`, return `{ pose: to, done: true }`.
- [ ] **Step 4:** Run `npm test -- flight`; expect PASS.
- [ ] **Step 5:** Commit: `git add -A && git commit -m "feat: camera flights and pose maths"`.

---

### Task 5: Procedural terrain behind a provider seam

**Files:**
- Create: `web/src/engine/terrain.ts`
- Test: `web/src/engine/terrain.test.ts`

**Interfaces:**
- Consumes: `Location`, `FeatureKind`, `latLonToVector3`, `MARS_RADIUS`.
- Produces:
  - `heightField(kind: FeatureKind): (x: number, y: number) => number` (x, y in [-1, 1]; returns roughly [-1, 1]; exactly 0 on the patch border; deterministic, no `Math.random`)
  - `interface TerrainPatch { geometry: THREE.BufferGeometry; centerHeight: number }` (`centerHeight` in world units above `MARS_RADIUS` at the location; geometry has attributes `position`, `normal`, `uv` and a float `aHeight` holding the normalized height)
  - `interface TerrainProvider { getPatch(loc: Location): Promise<TerrainPatch> }`
  - `class ProceduralTerrainProvider implements TerrainProvider { constructor(opts?: { segments?: number; exaggeration?: number }) }` (defaults: `segments` 160, `exaggeration` 0.18; relief in world units = `h × spanRad × MARS_RADIUS × exaggeration`)

- [ ] **Step 1: Write the failing tests.**

```ts
const KINDS = ['volcano', 'canyon', 'crater', 'basin'] as const
it.each(KINDS)('%s is zero on the border, finite inside, and deterministic', k => {
  const h = heightField(k)
  for (let i = 0; i <= 20; i++) { const t = -1 + i / 10
    for (const [x, y] of [[t, 1], [t, -1], [1, t], [-1, t]]) expect(h(x, y)).toBeCloseTo(0, 6)
    expect(Number.isFinite(h(t, t / 2))).toBe(true) }
  expect(h(0.31, -0.2)).toBe(h(0.31, -0.2))
})
it('feature shapes', () => {
  expect(heightField('volcano')(0.15, 0)).toBeGreaterThan(0.5)
  expect(heightField('crater')(0, 0)).toBeLessThan(-0.3)
  expect(heightField('crater')(0.5, 0)).toBeGreaterThan(0)       // rim
  expect(heightField('canyon')(0, 0)).toBeLessThan(-0.3)
  expect(heightField('basin')(0, 0)).toBeLessThan(-0.3)
})
it('patch geometry is curvature-correct and seamless with the globe', async () => {
  const { geometry, centerHeight } = await new ProceduralTerrainProvider({ segments: 8 }).getPatch(JEZERO)
  const pos = geometry.getAttribute('position'); expect(pos.count).toBe(81)
  // every border vertex sits exactly on the sphere; centre vertex is along the location direction at MARS_RADIUS + centerHeight
})
it('resolves for every location', async () => { for (const l of LOCATIONS) await expect(new ProceduralTerrainProvider({ segments: 8 }).getPatch(l)).resolves.toBeDefined() })
```

- [ ] **Step 2:** Run `npm test -- terrain`; expect FAIL.
- [ ] **Step 3:** Implement. Heights are a feature profile (volcano: broad cone with a caldera dip near the peak; canyon: a meandering trough along x; crater: bowl with a raised rim near r = 0.5; basin: wide shallow depression) plus small hash-based value-noise, all multiplied by a border window that is 1 inside `max(|x|,|y|) < 0.85` and smoothsteps to 0 at 1. Vertex placement: for grid point (x, y), `lat = lat0 + y × span/2`, `lon = lon0 + x × (span/2) / cos(lat0)`, then `latLonToVector3(lat, lon, MARS_RADIUS + h × relief)`. Use an even `segments` so a center vertex exists. Call `computeVertexNormals()` after filling positions.
- [ ] **Step 4:** Run `npm test -- terrain`; expect PASS.
- [ ] **Step 5:** Commit: `git add -A && git commit -m "feat: procedural terrain provider"`.

---

### Task 6: The globe in orbit

**Files:**
- Create: `web/src/engine/planet.ts`, `web/src/engine/MarsScene.ts`, `web/src/components/MarsCanvas.tsx`, `web/src/lib/webgl.ts`
- Modify: `web/src/App.tsx` (render only `MarsCanvas` full-bleed for now)
- Test: `web/src/lib/webgl.test.ts`

**Interfaces:**
- Consumes: `MARS_RADIUS`, `DEFAULT_ORBIT_POSE`.
- Produces:
  - `hasWebGL(): boolean`
  - `createGlobe(): THREE.Mesh` (shader material: Regolith base with large-scale and fine noise, darker maria patches, lit by a fixed sun direction; `side: FrontSide`)
  - `createAtmosphere(): THREE.Mesh` (slightly larger back-faced sphere, additive Fresnel rim in Halo)
  - `createStars(): THREE.Points`
  - `class MarsScene { constructor(canvas: HTMLCanvasElement, opts: { reducedMotion: boolean }); dispose(): void }` (Task 8 extends this). It creates the renderer, camera at `DEFAULT_ORBIT_POSE`, `OrbitControls` (no pan, `minDistance` 1.6, `maxDistance` 6, damping on), slow idle rotation that stops while the user drags, a `ResizeObserver`-driven resize, and a render loop.
  - `<MarsCanvas />` creates the scene in `useEffect` and calls `dispose()` in the cleanup.

- [ ] **Step 1: Write the failing test** in `webgl.test.ts`: with `HTMLCanvasElement.prototype.getContext` mocked to return `null`, `hasWebGL()` is `false`; mocked to return `{}`, it is `true`.
- [ ] **Step 2:** Run `npm test -- webgl`; expect FAIL.
- [ ] **Step 3:** Implement `hasWebGL` (create a canvas, try `webgl2` then `webgl`, wrap in try/catch). Implement the engine files and component per the interfaces. `dispose()` must cancel the animation frame, disconnect the `ResizeObserver`, dispose controls, geometries, materials and the renderer (`renderer.dispose()`), so React StrictMode's double mount in dev leaves exactly one live scene.
- [ ] **Step 4:** Run `npm test` (pass) and `npm run build` (succeeds).
- [ ] **Step 5: Look at it.** Start `npm run dev` in the background. With the Playwright MCP tools, open the dev URL, take a screenshot, and read `browser_console_messages`. Expect: a lit rust-colored globe with a pale-blue rim glow on a starry twilight background, dragging rotates it, and no console errors or "Context Lost" or "too many WebGL contexts" warnings. Fix the shaders until the globe reads as Mars, not as a flat red disc.
- [ ] **Step 6:** Commit: `git add -A && git commit -m "feat: orbit view with globe, atmosphere and stars"`.

---

### Task 7: Interface shell

**Files:**
- Create: `web/src/components/PlaceList.tsx`, `TitleCard.tsx`, `Dossier.tsx`, `Letterbox.tsx`, `Fallback.tsx`, `web/src/hooks/useReducedMotion.ts`, `web/src/styles/app.css`
- Modify: `web/src/App.tsx`, `web/src/components/MarsCanvas.tsx` (props), `web/src/main.tsx` (import `app.css`)
- Test: `web/src/components/PlaceList.test.tsx`, `web/src/App.test.tsx`

**Interfaces:**
- Consumes: `LOCATIONS`, `getLocation`, `STRINGS`, `viewReducer`, `INITIAL_VIEW`, `hasWebGL`, `formatCoords`.
- Produces:
  - `PlaceList(props: { locations: readonly Location[]; activeId: string | null; hoveredId: string | null; onSelect(id: string): void; onHover(id: string | null): void })`: a `<nav aria-label={STRINGS.listLabel}>` of `<button>`s; the active one has `aria-current="true"`
  - `TitleCard(props: { location: Location })`, `Dossier(props: { location: Location })`, `Letterbox(props: { closed: boolean })`, `Fallback()` (`role="alert"` with `STRINGS.noWebGL`)
  - `useReducedMotion(): boolean`
  - `MarsCanvas` props become `{ view: ViewState; hoveredId: string | null; reducedMotion: boolean; onPick(id: string): void; onHover(id: string | null): void; onFlightEnd(): void }` (in this task it still renders only the orbit globe and ignores the callbacks)
  - `App` rules: list shown when phase is `orbit` or `ascending`; letterbox closed and title card shown when phase is not `orbit`; dossier shown when phase is `surface`; a "Back to orbit" button when phase is `descending` or `surface`; `Escape` dispatches `back` (no effect in orbit). When `hasWebGL()` is false, App renders `Fallback` instead of `MarsCanvas`, and itself dispatches `flightDone` right after any `select` or `back` so the list and dossier remain usable.

- [ ] **Step 1: Write the failing tests.**

```tsx
// PlaceList.test.tsx
it('renders six buttons, keyboard-activatable, with the active one marked', async () => {
  const onSelect = vi.fn(); render(<PlaceList locations={LOCATIONS} activeId="gale" hoveredId={null} onSelect={onSelect} onHover={() => {}} />)
  expect(screen.getAllByRole('button')).toHaveLength(6)
  expect(screen.getByRole('button', { name: /gale crater/i })).toHaveAttribute('aria-current', 'true')
  await userEvent.tab(); await userEvent.keyboard('{Enter}'); expect(onSelect).toHaveBeenCalledWith('olympus-mons')
})
// App.test.tsx  (vi.mock MarsCanvas to a stub with a "finish flight" button calling onFlightEnd)
it('descends, shows the dossier, and returns', async () => {
  /* click Jezero Crater -> "Back to orbit" button and title card visible, list hidden, dossier not yet;
     click stub finish -> dossier visible with Jezero facts and '18.40° N, 77.50° E';
     press Escape -> list visible again; click finish -> back in orbit, no dossier */
})
it('Escape in orbit does nothing', async () => { /* press Escape; list still visible, no Back button */ })
it('without WebGL shows the alert, and the list and dossier still work', async () => {
  /* mock hasWebGL -> false; role=alert has STRINGS.noWebGL; click Hellas Planitia -> dossier for Hellas appears */
})
```

- [ ] **Step 2:** Run `npm test`; expect FAIL on the new tests.
- [ ] **Step 3: Implement components and CSS** following the spec's Visual design: globe full-bleed; place list on the right as a quiet column of Basalt-tinted text buttons (no identical rounded-card tiles; Halo focus ring, 3:1 contrast or better); one hint line bottom-left using `STRINGS.hint`; title card bottom-left in Young Serif at large size, with `letter-spacing` transitioning from wide to normal as the letterbox bars close (this is the one memorable moment; no other entrance animations); dossier on the right in a Basalt panel with the tagline, the facts as a definition list, and the coordinates; back button bottom-center. Under `@media (max-width: 640px)` the list becomes a horizontally scrollable strip at the bottom and the dossier becomes a bottom sheet. Under `@media (prefers-reduced-motion: reduce)` all transitions are `none`. Implement `useReducedMotion` with `matchMedia` and a change listener.
- [ ] **Step 4:** Run `npm test` and `npm run build`; expect all pass.
- [ ] **Step 5:** Commit: `git add -A && git commit -m "feat: interface shell and view wiring"`.

---

### Task 8: Pins, picking, descent and return

**Files:**
- Modify: `web/src/engine/MarsScene.ts`, `web/src/components/MarsCanvas.tsx`
- Test: browser verification (the scene needs WebGL, which jsdom lacks)

**Interfaces:**
- Consumes: `LOCATIONS`, `createFlight`, `sampleFlight`, `flightDuration`, `surfacePose`, `orbitPoseAbove`, `isClick`, `ProceduralTerrainProvider`, `TerrainProvider`.
- Produces:
  - `interface SceneEvents { onPick(id: string): void; onHover(id: string | null): void; onFlightEnd(): void }`
  - `MarsScene` constructor becomes `(canvas, events: SceneEvents, opts: { reducedMotion: boolean; terrain?: TerrainProvider })` and gains: `setHovered(id: string | null): void`, `descendTo(loc: Location): void`, `ascend(): void`, `setReducedMotion(v: boolean): void`, `projectPin(id: string): { x: number; y: number } | null` (CSS pixels relative to the canvas, or `null` if the pin faces away)
  - `MarsCanvas` syncs `view` to the scene: phase changes to `descending` call `descendTo`, to `ascending` call `ascend`; `hoveredId` calls `setHovered`. Under `import.meta.env.DEV` it sets `window.__mars = scene`.

- [ ] **Step 1:** Pins: each location gets a small Halo ring plus dot oriented along its surface normal, a larger invisible hit sphere for picking, a scale that tracks camera distance so pins stay a constant size on screen, and a hover state (slightly larger, brighter). Hidden while the view is `surface`. Pointer handling: `pointermove` raycasts for hover (cursor `pointer`); a pick fires `onPick` only on `pointerup` over a pin when `isClick(downPos, upPos)` is true.
- [ ] **Step 2:** Flights: `descendTo` asks the terrain provider for the patch, builds the patch mesh (terrain material tinted Regolith to Dust by `aHeight`, lit by the same sun as the globe, opacity ramping in over the last 40% of the descent), then creates a flight from the camera's current pose to `surfacePose(loc, centerHeight)`. `ascend` creates a flight from the current pose to `orbitPoseAbove(loc)` and fades the patch out. Starting any flight replaces the previous one (no stale `onFlightEnd`). Duration comes from `flightDuration(loc.spanDeg, reducedMotion)`. Controls are disabled during flights and the surface view, and on arrival in orbit re-enabled with target at the origin. `onFlightEnd` fires exactly once per flight. While the patch is visible set the globe material `depthWrite = false` (so patch parts below the sphere, such as crater bowls, are not hidden by it) and give the patch a higher `renderOrder`; restore `depthWrite = true` and dispose the patch geometry and material when the patch is removed.
- [ ] **Step 3: Verify in the browser** (dev server running; Playwright MCP):
  - Click "Jezero Crater" in the list; after about 4 s, screenshot. Expect the camera over a crater patch, letterbox bars closed, title card and dossier visible, no seam or hole where the patch meets the globe.
  - Press Escape; after about 4 s expect orbit view, pins and list back.
  - Click "Valles Marineris", then click "Back to orbit" about 1 s into the descent, then immediately click another place once the list is back: expect no stuck state and no console errors.
  - Drag test: with `window.__mars.projectPin('gale')` get the pin's position, then `mouse.down` on it, move 40 px, `mouse.up`: expect the view to stay in orbit (no "Back to orbit" button).
  - Click test: `mouse.down` and `mouse.up` on the same pin position: expect the descent to start.
  - `browser_console_messages` shows no errors.
- [ ] **Step 4:** Run `npm test` and `npm run build`; expect pass.
- [ ] **Step 5:** Commit: `git add -A && git commit -m "feat: pins, picking, descent and return"`.

---

### Task 9: Polish, responsive and accessibility pass

**Files:**
- Modify: `web/src/styles/app.css` and any component found wanting; Create: `README.md` (repo root)

**Interfaces:**
- Consumes: the finished app.

- [ ] **Step 1: Phone width.** Resize the Playwright window to 390 × 844. Screenshot orbit and surface views for one place. Expect: no horizontal page scroll, list strip reachable, dossier readable as a bottom sheet, title card not covered by the dossier, pins tappable. Fix CSS as needed.
- [ ] **Step 2: Keyboard.** Using only Tab, Enter and Escape: reach the list, select a place, wait for the surface view, tab to the back button, return. Expect a visible Halo focus ring at every stop and no focus lost to a hidden element. Fix as needed (for example, move focus to the back button when the surface view opens and back to the active list item on return).
- [ ] **Step 3: Reduced motion.** `browser_emulate_media` with `reducedMotion: reduce`, reload, pick a place. Expect the surface view within one frame and the dossier visible, then Escape returns to orbit immediately.
- [ ] **Step 4: Strict-mode and context health.** In dev, pick and return from all six places in sequence. Expect no console errors or warnings about WebGL contexts, and a flat frame rate.
- [ ] **Step 5: Critique pass.** Screenshot the final orbit and surface views and compare against the spec's Visual design: the planet is the only warm thing on screen; the descent is the only animated moment; no tell-tale defaults crept in (all-caps labels, identical rounded cards, middle-dot strings). Remove one accessory.
- [ ] **Step 6:** Write `README.md`: what this is, `cd web && npm install && npm run dev`, `npm test`, a short description of the `TerrainProvider` seam and where real data plugs in.
- [ ] **Step 7:** Run `npm test` and `npm run build`; expect pass. Commit: `git add -A && git commit -m "chore: polish, responsive and accessibility pass, README"`.

---

## Later (not in this plan)

Real elevation and imagery: implement `TerrainProvider` against NASA/USGS Mars data (verify dataset names and licences first), add a FastAPI `api/` that proxies and caches tiles, then add LOD tiling so the patch grows from a span-sized square to a streamed tile set.
