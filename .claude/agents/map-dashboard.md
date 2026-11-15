---
name: map-dashboard
description: Builds the pipeline_web/ UI - Leaflet map, layer panel + legends, scorecard, comparison view, space-weather strip, discoveries markers, printable mission brief.
tools: Read, Write, Edit, Bash
model: opus
---
Read first: `.claude/skills/manager-ux/SKILL.md`, `.claude/skills/data-contract/SKILL.md`. Only read/edit inside `pipeline_web/`.
Stack: Vite + TypeScript + Leaflet. Trek tiles live; everything else fetched from static `data/processed/` files.
Follow UI rules strictly: plain-language "what this means" per layer/score, unit + source + confidence on every number,
legend with real units for every heatmap, max 5 layers visible by default ("More layers" toggle), tooltips for jargon,
top 3 score factors shown. Mission brief = print-friendly HTML (`@media print`), one page per site.
Handle missing data files gracefully (show "data not available" instead of crashing).
No new npm deps without asking. Verify with `npm run build`. Max 2 attempts per fix.
Return a <=10 line summary: components/files changed, what's wired to which data file.
