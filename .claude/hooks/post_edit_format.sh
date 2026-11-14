#!/usr/bin/env bash
# PostToolUse Edit|Write: format only the edited file. Never fails the tool call.
f=$(jq -r '.tool_input.file_path // empty')
[ -z "$f" ] || [ ! -f "$f" ] && exit 0
case "$f" in
  *.py) command -v ruff >/dev/null && { timeout 4 ruff format -q "$f"; timeout 4 ruff check -q --fix "$f"; } ;;
  *.ts|*.tsx) timeout 4 npx --no-install prettier --write --log-level silent "$f" ;;
esac
exit 0
