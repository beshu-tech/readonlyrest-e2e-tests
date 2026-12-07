#!/usr/bin/env bash
# Tests the plugin branch that a pre-build dispatch builds: the target branch when the plugin repo has
# it, else the base branch of the change. A wrong answer tests a change against the wrong plugin code.

set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
TEST_ROOT=$(mktemp -d)
trap 'rm -rf "$TEST_ROOT"' EXIT
export TEST_LOG="$TEST_ROOT/gh.log"

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

# gh answers a branch lookup from TEST_BRANCHES (space-separated), or fails with TEST_GH_ERROR.
mkdir -p "$TEST_ROOT/bin"
cat > "$TEST_ROOT/bin/gh" <<'STUB'
#!/usr/bin/env bash
echo "gh $*" >> "$TEST_LOG"
if [ "$1" = api ] && [[ $2 == repos/*/branches/* ]]; then
  [ -z "${TEST_GH_ERROR:-}" ] || { echo "gh: $TEST_GH_ERROR" >&2; exit 1; }
  branch=${2#repos/*/*/branches/}
  [[ " ${TEST_BRANCHES:-} " == *" $branch "* ]] && exit 0
  echo "gh: Branch not found (HTTP 404)" >&2
  exit 1
fi
exit 0
STUB
chmod +x "$TEST_ROOT/bin/gh"
export PATH="$TEST_ROOT/bin:$PATH"

# shellcheck disable=SC1091
. "$SCRIPT_DIR/../../../ci/prebuild-images-lib.sh"

check() {
  local expected=$1 actual
  shift
  : > "$TEST_LOG"
  actual=$(_plugin_build_branch sscarduzio/plugin token "$@")
  [ "$actual" = "$expected" ] || fail "_plugin_build_branch $*: expected '$expected', got '$actual'"
}

export TEST_BRANCHES="master develop feature/x"
check feature/x feature/x master
check master feature/y master
check feature/y feature/y ""
[ ! -s "$TEST_LOG" ] || fail "no base branch must not ask GitHub: $(cat "$TEST_LOG")"
check "" "" master
TEST_GH_ERROR="HTTP 502: Bad Gateway" check feature/y feature/y master

# The dispatch sends the build branch as target_branch, for each plugin.
# shellcheck disable=SC2317  # called by the dispatch functions
_dispatch_prebuild_workflow() { shift 6; echo "$*" >> "$TEST_ROOT/dispatch.log"; }
export ROR_GH_TOKEN=token
for plugin in es kbn; do
  : > "$TEST_ROOT/dispatch.log"
  "dispatch_${plugin}_prebuild_image" 9.5.4 feature/y run-1 false master
  grep -q -- "-f target_branch=master " "$TEST_ROOT/dispatch.log" || fail "$plugin: $(cat "$TEST_ROOT/dispatch.log")"
  : > "$TEST_ROOT/dispatch.log"
  "dispatch_${plugin}_prebuild_image" 9.5.4 feature/y run-1
  grep -q -- "-f target_branch=feature/y " "$TEST_ROOT/dispatch.log" || fail "$plugin without a base: $(cat "$TEST_ROOT/dispatch.log")"
done

echo "prebuild-build-branch.test.sh: all tests passed"
