#!/usr/bin/env bash
# Fake secrets are assembled at runtime so the test never matches itself.
set -u
base="$(cd "$(dirname "$0")" && pwd)"
hook="$base/block-secrets-on-commit.sh"
scanner="$base/scan-staged.sh"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
repo="$work/repo"
fail=0
passed=0
failed=0
init_repo() {
  mkdir -p "$1"
  git -C "$1" init -q
  git -C "$1" -c user.email=test@noreply.example -c user.name=Test -c core.hooksPath=/dev/null commit -q --allow-empty -m init
}
check() {
  if [[ "$1" == "$2" ]]; then
    echo "ok   $3"; passed=$((passed + 1))
  else
    echo "FAIL $3 (got $1, expected $2)"; failed=$((failed + 1)); fail=1
  fi
}
run() {
  out=$(jq -n --arg c "$3" --arg d "$repo" '{tool_input:{command:$c},cwd:$d}' | bash "$hook" 2>&1)
  check "$?" "$1" "$2"
}
contains() { [[ "$out" == *"$1"* ]]; check "$?" 0 "$2"; }
redacted() { [[ "$out" != *"$key"* ]]; check "$?" 0 'token is absent from output'; }
init_repo "$repo"
echo hello >"$repo/clean.md"
git -C "$repo" add clean.md
run 0 'clean commit passes' 'git commit -m x'
run 0 'non-commit command passes' 'ls -la'
key="sk-""ant-$(printf 'a%.0s' {1..30})"
printf 'token=%s\n' "$key" >"$repo/leak.md"
git -C "$repo" add leak.md
run 2 'staged API key blocks' 'git add . && git commit -m x'
redacted
contains 'leak.md:1: anthropic-key' 'reports path, line and kind'
run 0 'git log passes' 'git log --oneline'
git -C "$repo" reset -q leak.md
touch "$repo/.env"
git -C "$repo" add .env
run 2 'blocked filename blocks' "git -C \"$repo\" commit -m x"
contains '.env:1: blocked-file' 'reports blocked filename'
git -C "$repo" reset -q .env
git -C "$repo" -c user.email=test@noreply.example -c user.name=Test -c core.hooksPath=/dev/null commit -q -m clean
printf '"private_%s": "x"\n' key >>"$repo/clean.md"
run 0 'unstaged changes pass ordinary commit' 'git commit -m x'
run 2 'combined -am scans tracked changes' 'git commit -am x'
run 2 '--all scans tracked changes' 'git commit --all -m x'
contains 'clean.md:2: service-account-key' 'uses hunk new-file line number'
repo1="$repo"
repo="$work/thư mục có space"
init_repo "$repo"
printf '%s\n' "$key" >"$repo/leak.md"
git -C "$repo" add leak.md
run 2 'spaces and Vietnamese path block correctly' 'git commit -m x'
redacted
# The scanner is installed alongside the Claude hook in a project.
mkdir -p "$repo/.claude/hooks" "$work/git-hooks"
if [[ -f "$scanner" && -f "$base/git-pre-commit" ]]; then
  cp "$scanner" "$repo/.claude/hooks/scan-staged.sh"
  cp "$base/git-pre-commit" "$work/git-hooks/pre-commit"
  chmod +x "$work/git-hooks/pre-commit"
fi
out=$(git -C "$repo" -c user.email=test@noreply.example -c user.name=Test -c core.hooksPath="$work/git-hooks" commit -qm blocked 2>&1)
check "$?" 1 'native Git hook blocks commit'
redacted
git -C "$repo" cat-file -e HEAD:leak.md 2>/dev/null
check "$?" 128 'blocked file never enters HEAD'
case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*) echo 'skip missing-jq checks: Git Bash cannot link tool binaries into an isolated PATH' ;;
  *)
  mkdir "$work/no-jq"
  for tool in bash git grep sed cut; do ln -s "$(command -v "$tool")" "$work/no-jq/$tool"; done
  payload=$(jq -n --arg d "$repo" '{tool_input:{command:"git commit -m x"},cwd:$d}')
  out=$(PATH="$work/no-jq" bash "$hook" <<<"$payload" 2>&1)
  check "$?" 2 'missing jq blocks commit'
  contains jq 'missing jq explains requirement'
  out=$(PATH="$work/no-jq" bash "$hook" <<<'{"tool_input":{"command":"git log"}}' 2>&1)
  check "$?" 0 'missing jq allows non-commit commands'
  ;;
esac
printf garbage >"$work/bad-index"
out=$(GIT_INDEX_FILE="$work/bad-index" bash "$scanner" -C "$repo" 2>&1)
check "$?" 2 'scanner reports unreadable diff'
out=$(GIT_INDEX_FILE="$work/bad-index" bash "$hook" <<<"$payload" 2>&1)
check "$?" 2 'wrapper blocks unreadable diff'
# Exercise every content kind, including additions that start with plus signs.
repo="$repo1"
git -C "$repo" checkout -- clean.md
kinds=(anthropic-key github-token google-api-key aws-access-key slack-token private-key service-account-key env-token)
values=("$key" "gh""p_$(printf 'b%.0s' {1..30})" "AIz""a$(printf 'c%.0s' {1..35})" "AKI""A$(printf 'D%.0s' {1..16})" "xox""b-1234567890-abcdefghij" "-----BEGIN RSA PRIVATE ""KEY-----" '"private_''key": "x"' "ANTHROPIC_AUTH_""TOKEN=$(printf 'e%.0s' {1..30})")
for i in "${!kinds[@]}"; do
  printf 'safe\n+%s\n' "${values[$i]}" >"$repo/kind.md"
  git -C "$repo" add kind.md
  out=$(bash "$scanner" -C "$repo" 2>&1)
  check "$?" 1 "scanner blocks ${kinds[$i]}"
  contains "kind.md:2: ${kinds[$i]}" "reports ${kinds[$i]} safely"
  key="${values[$i]}"; redacted
 done
git -C "$repo" reset -q kind.md
out=$(bash "$scanner" -C "$repo" 2>&1)
check "$?" 0 'scanner returns clean status'
check "$out" '' 'clean scanner is silent'
printf 'Tests: %s passed, %s failed, %s total\n' "$passed" "$failed" "$((passed + failed))"
exit "$fail"
