#!/usr/bin/env bash
# Claude Code runs this in the background after each of its shell commands
# (.claude/settings.json). After one that pushes or opens a pull request it
# brings the AI token comments and the badge up to date.

command=$(jq -r '.tool_input.command // empty')
grep -qE '\bgit\b.*\bpush\b|\bgh pr create\b' <<<"$command" || exit 0
# The logs are only on the computer of the one who works on it
[ "$CLAUDE_CODE_REMOTE" = true ] && exit 0

cd "$(dirname "$0")/../.." || exit 0
log="${TMPDIR:-/tmp}/ai-tokens-$(id -u).log"
# One at a time, or a new pull request could get two comments
exec 9>"$log.lock"
flock 9
if ! pnpm run tokens --publish >"$log" 2>&1; then
  jq -n --arg log "$log" '{systemMessage: "The AI token counts were not updated: see \($log)"}'
fi
