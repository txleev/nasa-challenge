# Parallel work
- One git worktree per teammate/feature, one Claude session per worktree:
  `git worktree add ../mm-web web-feature` (new branch `web-feature` checked out in `../mm-web`).
- Merge via small, frequent commits into the integration branch; rebase often.
- Feature split:
  1. sources (`pipeline/sources/*`)
  2. heatmap layers (`data/processed/<site>/*.png`, `layers.json`)
  3. scoring + requirements (`pipeline/scoring.py`, scorecards, `comparison.json`)
  4. map + dashboard (`pipeline_web/`)
  5. discoveries curation + pitch (`discoveries.geojson`, README, submission, video)
- The data-contract skill (`.claude/skills/data-contract/SKILL.md`) is the ONLY shared interface. Change it only together.
- Clean up: `git worktree remove ../mm-web`.
