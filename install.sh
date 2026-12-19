#!/usr/bin/env bash
set -euo pipefail

usage() { printf 'Usage: install.sh [--version <tag>] [--dir <path>]\n' >&2; }
fail() { printf 'agent-kit installer: %s\n' "$1" >&2; exit "${2:-1}"; }

version=''
destination="${AGENT_KIT_HOME:-$HOME/.agent-kit}"
while (($#)); do
  case "$1" in
    --version) (($# >= 2)) || { usage; exit 2; }; version=$2; shift 2 ;;
    --dir) (($# >= 2)) || { usage; exit 2; }; destination=$2; shift 2 ;;
    *) usage; exit 2 ;;
  esac
done

command -v git >/dev/null 2>&1 || fail 'git is required.'
command -v node >/dev/null 2>&1 || fail 'Node.js 22 or later is required.'
node_major=$(node -p 'Number(process.versions.node.split(".")[0])')
[[ "$node_major" =~ ^[0-9]+$ ]] && ((node_major >= 22)) || fail 'Node.js 22 or later is required.'

repo_url=${AGENT_KIT_REPO_URL:-https://github.com/QuyTran-3012/agent-kit.git}
script_dir=''
script_source=${BASH_SOURCE[0]:-}
if [[ -n "$script_source" && "$script_source" != "-" && -f "$script_source" ]]; then
  candidate=$(cd "$(dirname "$script_source")" && pwd)
  if git -C "$candidate" rev-parse --show-toplevel >/dev/null 2>&1 && [[ -f "$candidate/VERSION" ]]; then
    script_dir=$candidate
  fi
fi
if [[ -z "$version" ]]; then
  [[ -n "$script_dir" ]] || { usage; fail '--version is required when installing from a pipe.' 2; }
  version="v$(<"$script_dir/VERSION")"
fi
expected=${version#v}

if [[ -e "$destination" ]]; then
  actual=$(git -C "$destination" remote get-url origin 2>/dev/null) || fail 'destination exists but is not a Git clone with an origin.'
  [[ "$actual" == "$repo_url" ]] || fail 'destination origin does not match the requested repository.'
else
  mkdir -p "$(dirname "$destination")"
  git clone --branch "$version" "$repo_url" "$destination"
fi

actual_version=$(<"$destination/VERSION") || fail 'destination has no VERSION file.'
[[ "$actual_version" == "$expected" ]] || fail "VERSION $actual_version does not match tag $version."

bin_dir="$HOME/.local/bin"
mkdir -p "$bin_dir"
shim="$bin_dir/agent-kit"
cat > "$shim" <<SHIM
#!/usr/bin/env bash
exec node "$destination/cli/agent-kit.mjs" "\$@"
SHIM
chmod 755 "$shim"
case ":${PATH}:" in
  *":$bin_dir:"*) ;;
  *) printf 'Add %s to your PATH to run agent-kit.\n' "$bin_dir" ;;
esac
