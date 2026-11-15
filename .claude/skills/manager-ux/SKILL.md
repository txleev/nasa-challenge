---
name: manager-ux
description: UI rules, palettes, legend pattern, wording guide and scorecard layout for the manager-facing dashboard. Use for any pipeline_web/ UI work or any user-facing text.
---
# Manager UX
## Rules
- Plain language first, numbers second. Every layer/score: one sentence "what this means".
- Every number: unit + source + confidence label (High/Medium/Low from resolution + coverage).
- Heatmaps: legend with real units; sequential colour-blind-safe (viridis, cividis); diverging (RdBu/PuOr) only for above/below a threshold.
- Max 5 layers visible by default; rest behind "More layers". Jargon gets a tooltip.
- Scores explainable: show the 3 factors that moved the score most (± points, reason).

## Palettes
Sequential: viridis (hazard, slope, dose), cividis (temperature range).
Verdict: GO `#1a9850`, CAUTION `#fdae61`, NO-GO `#d73027` — always with text/icon, never colour alone.

## Legend pattern
Title (units) · gradient bar with 3-5 labelled stops in real units · one-line meaning · "Source: X · Confidence: Medium ⓘ".

## Wording
Risk scale: "Low risk" / "Manageable with extra gear" / "Serious risk" / "Not feasible today".
Swap jargon: regolith → "loose soil", DEM → "elevation map", SEP → "solar particle storm", CME → "solar storm cloud", mSv → tooltip "radiation dose".
Confidence: High = measured on site or fine resolution; Medium = orbital data, moderate resolution; Low = modelled/extrapolated or coarse.

## Scorecard layout (top → bottom)
1. Site name + verdict badge + score /100 + one-sentence summary.
2. "What moved the score" — 3 factor rows (±pts, reason, source).
3. Top 3 limitations.
4. Requirements grid: gear · EVA limit (h) · crew · rover · power/heating.
5. Data confidence + "Export mission brief" (print HTML, one page).
