# Areography: 3D Mars with zoomable locations (design)

Status: draft for review. The requester said "just improvise", so every choice below is the author's call unless marked "requested".

## Intent and why

A browser prototype of Mars as a 3D globe. Six named places sit on it. The viewer picks one and the camera descends from orbit to a surface view of that place, like the campaign map in the Battlefield 1 story mode: a cinematic swoop, a title card, a short dossier. (requested)

The prototype will later get real terrain from NASA and other open data on zoom. (requested) So the surface view must be fed through a swappable terrain interface, with procedural terrain as the first implementation.

## Goals

- Orbit view: draggable, zoomable Mars with atmosphere glow and stars.
- Six locations, each reachable from a pin on the globe or from a list. Both work by mouse and by keyboard.
- Cinematic descent and return: camera flight, letterbox bars, title card, dossier panel.
- Surface view: curvature-correct terrain patch around the location, shaped by feature type (volcano, canyon, crater, basin).
- A `TerrainProvider` seam so real elevation and imagery can replace the procedural patch with no UI changes.

## Non-goals

- No real NASA data in this version. No network calls at runtime.
- No accounts, backend, or persistence.
- No physical accuracy of surface relief (height is exaggerated).
- No gameplay, units, or mission content.

## Anti-goals (failure even if it "works")

- Looks like a generic space-tech landing page: rust-on-cream, neon-on-black, identical rounded cards.
- Locks the viewer out: input during a flight must never leave the app stuck or in a wrong state.
- Breaks without WebGL or with reduced-motion on, instead of saying so or degrading.

## Constraints

- Desktop and phone width (down to 390 px). Keyboard focus always visible. `prefers-reduced-motion` respected.
- Runs from `npm run dev` with no external services. Fonts bundled, not fetched from a CDN.
- The frontend lives in `web/`. There is no Python backend in this version (FastAPI was offered "if needed" and nothing needs it yet). It joins at the repo root as `api/` when real data arrives, as a proxy and cache for NASA/USGS tiles.
- The author is in Kyrgyzstan and the user-facing language is English for now. Strings live in one data file so they can be translated later.

## Approaches considered

| Option | Trade-off | Verdict |
|---|---|---|
| A. React + Vite + TSX for the interface, plus an imperative three.js `MarsScene` class that owns the canvas (procedural shaders, own camera rig) | Full control of the cinematic camera and look. The camera and terrain maths are plain TypeScript, testable without React or WebGL. Real data later means writing a tile loader ourselves. | Chosen. React + Vite + TSX is requested; the split is the author's call |
| B. CesiumJS or a globe library with Mars imagery | Real tiles sooner. Heavy, earth-centric look, hard to get the dossier-and-letterbox feel. | Rejected: look is the point of the prototype |
| C. react-three-fiber for the scene as well | Nice component model. The flight and terrain code is imperative and per-frame, so React adds little and makes it harder to test. | Rejected: React is used for the interface only |

The real-data path under A: implement `TerrainProvider` against NASA/USGS elevation and imagery tiles, then add LOD tiling. Data source names and licences must be verified when that work starts.

## Visual design (author's call, reviewed against the generic defaults)

Idea: the planet is the only warm thing on screen. Everything else is Martian twilight, the pale blue that real Mars sunsets have. That keeps the obvious "red planet on black with a rust accent" look away from the interface.

| Token | Hex | Use |
|---|---|---|
| Twilight | #0C1822 | page background |
| Basalt | #1B2B38 | panels, letterbox bars |
| Frost | #DDE7EC | primary text |
| Dust | #C99A6B | secondary text, terrain highlights |
| Regolith | #A8482F | planet surface only |
| Halo | #8FCBEA | pins, focus ring, atmosphere rim |

Type: Young Serif for place names (title card, dossier heading). Atkinson Hyperlegible Next for everything else. Sentence case, no all-caps labels, no numbered markers (the places are not a sequence), no monospace data labels, no middle-dot strings.

Layout: orbit view has the globe full-bleed, a quiet place list on the right, one short instruction bottom-left. Surface view adds letterbox bars, the place name as a large title card bottom-left, a dossier panel on the right, and a back button.

```
Orbit                                   Surface
+-----------------------------------+   +-----------------------------------+
| Areography             Olympus Mons|   |###################################|
|                        Valles Mar..|   |            terrain                |
|        ( globe )       Jezero      |   |                       +---------+ |
|                        Gale        |   | Olympus Mons          | dossier | |
|                        Hellas     |   | 18.65 N, 133.80 W     +---------+ |
| Drag to turn. Pick a place.        |   |###### Back to orbit ##############|
+-----------------------------------+   +-----------------------------------+
```

The one memorable moment is the descent: letterbox bars close in while the place name tightens from wide letter-spacing to normal. Everything else stays still.

Changed after review: first instinct was a rust-and-parchment field-journal look. That is the common "Mars" default and would have competed with the planet, so the interface went cool blue and the planet kept the warmth.

## Locations (approximate coordinates, east longitude; facts to be verified before sharing)

| id | Name | Kind | lat | lon | span (deg) |
|---|---|---|---|---|---|
| olympus-mons | Olympus Mons | volcano | 18.65 | -133.8 | 12 |
| valles-marineris | Valles Marineris | canyon | -14.0 | -59.0 | 28 |
| jezero | Jezero Crater | crater | 18.4 | 77.5 | 4 |
| gale | Gale Crater | crater | -5.4 | 137.8 | 5 |
| hellas | Hellas Planitia | basin | -42.7 | 70.0 | 32 |
| elysium-mons | Elysium Mons | volcano | 25.0 | 147.2 | 10 |

## Left to the builder

Exact shader tuning, easing curves, flight duration within 2 to 3.5 s, terrain height exaggeration, and pin styling, as long as the tokens above hold.
