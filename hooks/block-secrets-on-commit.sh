#!/usr/bin/env bash
# Claude PreToolUse wrapper: exit 2 blocks the tool call.
set -u
input=''
while IFS= read -r line || [[ -n "$line" ]]; do input+="$line"$'\n'; done
if ! command -v jq >/dev/null 2>&1; then
  if [[ "$input" == *commit* ]]; then
    echo 'Secret scan blocked: install jq before committing.' >&2
    exit 2
  fi
  exit 0
fi
if ! cmd=$(jq -er '.tool_input.command // "" | strings' <<<"$input" 2>/dev/null); then
  echo 'Secret scan blocked: cannot read hook JSON.' >&2
  exit 2
fi
# Accept Git global options and quoted paths before the commit subcommand.
grep -Eq '(^|[;&|[:space:]])git[[:space:]]+([^;&|]*[[:space:]])?commit([[:space:]]|$)' <<<"$cmd" || exit 0
if ! cwd=$(jq -er '.cwd // "." | strings' <<<"$input" 2>/dev/null); then
  echo 'Secret scan blocked: cannot read hook cwd.' >&2
  exit 2
fi
args=(-C "$cwd")
grep -Eq '[[:space:]](--all|-[a-zA-Z]*a[a-zA-Z]*)([[:space:]]|$)' <<<"$cmd" && args+=(--all)
bash "${BASH_SOURCE[0]%/*}/scan-staged.sh" "${args[@]}"
status=$?
if (( status != 0 )); then
  echo 'Commit blocked: remove flagged files or lines from the commit and retry; resolve scanner errors first.' >&2
  exit 2
fi
exit 0
