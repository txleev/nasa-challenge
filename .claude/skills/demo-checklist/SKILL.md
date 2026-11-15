---
name: demo-checklist
description: What judges need, deploy steps and submission fields for NASA Space Apps 2026. Use when preparing the demo, deploy, README or submission.
---
# Demo checklist
## Judges must see
- [ ] Multiple missions/sites: Jezero + Gale (validation) and >= 2 new sites (Arcadia Planitia, Hellas floor, Valles Marineris walls).
- [ ] 3+ NASA data types: imagery tiles, elevation-derived heatmaps, geologic map, rover traverses/images, DONKI space weather, discoveries.
- [ ] Safety: hazard/slope/radiation layers + GO/CAUTION/NO-GO with reasons.
- [ ] Route/POV: traverse line + Perseverance "what the ground looks like" photos.
- [ ] Space-weather strip with recent events / predicted Mars arrivals.
- [ ] Comparison view (2-4 sites) and one-page mission brief export.
- [ ] Every layer: legend + units + source + confidence. Credits page.

## Deploy
1. `make process SITE=<each site>` → commit only small files in `data/processed/`.
2. `cd pipeline_web && npm run build` → static `pipeline_web/dist/` (serve `data/processed/` alongside).
3. Host static (GitHub Pages / Netlify). Check in a fresh browser (Claude in Chrome): tiles, CORS, paths, print view.

## Submission fields
Project name · one-line summary · description (problem → manager → solution) · NASA data used (with links) ·
partner agency data (if any) · tools/languages · demo URL · repo URL · video (≤ 2 min) · team · AI-use disclosure.
