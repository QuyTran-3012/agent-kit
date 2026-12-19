#!/usr/bin/env bash
# Shared Git scanner. Never print diff content or Git error output.
# Patterns use [x] spelling so the scanner does not match its own source.
set -u
cwd=.
revision=(--cached)
while (( $# )); do
  case "$1" in
    -C) (( $# >= 2 )) || exit 2; cwd=$2; shift 2 ;;
    --all) revision=(HEAD); shift ;;
    *) echo 'secret-scan: invalid arguments' >&2; exit 2 ;;
  esac
done
error() { echo 'secret-scan: cannot read diff' >&2; exit 2; }
# Keep NUL-delimited names intact, including whitespace and non-ASCII paths.
names=$(mktemp) || error
trap 'rm -f "$names"' EXIT
git_args=(-C "$cwd" -c core.quotePath=false)
diff_args=(diff --no-ext-diff --no-textconv --no-color "${revision[@]}")
if ! git "${git_args[@]}" "${diff_args[@]}" --name-only --diff-filter=ACMRT -z >"$names" 2>/dev/null; then
  error
fi
kinds=(anthropic-key github-token google-api-key aws-access-key slack-token private-key service-account-key env-token)
patterns=(
  'sk[-]ant-[A-Za-z0-9_-]{20,}'
  '(gh[pousr]_[A-Za-z0-9]{30,}|github_pat[_][A-Za-z0-9_]{20,})'
  'AIz[a][0-9A-Za-z_-]{35}'
  '(AKI[A]|ASI[A])[A-Z0-9]{16}'
  'xox[baprs]-[A-Za-z0-9-]{10,}'
  'BEGIN [A-Z ]*PRIVATE KE[Y]'
  '"private_ke[y]"[[:space:]]*:'
  '[A-Z][A-Z0-9_]*(TOKE[N]|API_KE[Y]|SECRE[T]|PASSWOR[D])"?[[:space:]]*[:=][[:space:]]*"?[A-Za-z0-9_/-]{20,}'
)
found=0
while IFS= read -r -d '' path; do
  # Escape control characters in diagnostic paths to preserve one line per finding.
  display=${path//\\/\\\\}
  display=${display//$'\n'/\\n}
  display=${display//$'\r'/\\r}
  display=${display//$'\t'/\\t}
  filename=${path##*/}
  case "$filename" in
    .env|.env.*|antigravity-oauth-token|google_accounts.json|settings.local.json)
      printf 'secret-scan: %s:1: blocked-file\n' "$display" >&2
      found=1
      continue ;;
  esac
  if ! diff=$(git "${git_args[@]}" "${diff_args[@]}" -U0 -- ":(literal)$path" 2>/dev/null); then
    error
  fi
  line_number=0
  in_hunk=0
  while IFS= read -r line; do
    if [[ "$line" =~ ^@@\ -[0-9]+(,[0-9]+)?\ \+([0-9]+)(,[0-9]+)?\ @@ ]]; then
      line_number=${BASH_REMATCH[2]}
      in_hunk=1
    elif (( in_hunk )) && [[ "$line" == +* ]]; then
      content=${line:1}
      for i in "${!patterns[@]}"; do
        if [[ "$content" =~ ${patterns[$i]} ]]; then
          printf 'secret-scan: %s:%s: %s\n' "$display" "$line_number" "${kinds[$i]}" >&2
          found=1
        fi
      done
      line_number=$((line_number + 1))
    elif (( in_hunk )) && [[ "$line" == ' '* ]]; then
      line_number=$((line_number + 1))
    fi
  done <<<"$diff"
done <"$names"
exit "$found"
