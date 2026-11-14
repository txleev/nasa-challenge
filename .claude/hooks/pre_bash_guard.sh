#!/usr/bin/env bash
# PreToolUse Bash: block staging rasters/archives/raw data.
cmd=$(jq -r '.tool_input.command // empty')
if echo "$cmd" | grep -qE 'git[[:space:]]+add' && \
   echo "$cmd" | grep -qE '(\.tif\b|\.img\b|\.zip\b|data/raw|git[[:space:]]+add[[:space:]]+(-A|--all|\.)([[:space:]]|$))'; then
  echo "Blocked: do not git add *.tif/*.img/*.zip or data/raw/ (and avoid 'git add -A/.'; add explicit paths)." >&2
  exit 2
fi
exit 0
