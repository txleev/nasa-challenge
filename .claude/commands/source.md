---
description: Implement one pipeline data source via data-source-builder
argument-hint: <source-name>
---
Delegate to the `data-source-builder` subagent: implement `pipeline/sources/$ARGUMENTS.py` only.
Give it the source's section from `.claude/skills/nasa-data-sources/SKILL.md` and the relevant schema from the data-contract skill. Relay its summary.
