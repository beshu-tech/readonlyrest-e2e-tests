#!/usr/bin/env bash
# Each case runs the script with a fake curl that gives the reply of the ROR API.

set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
TOOL="$SCRIPT_DIR/../../../e2e-tests/is-new-kibana-minor.sh"
TEST_ROOT=$(mktemp -d)
trap 'rm -rf "$TEST_ROOT"' EXIT

fail() {
    echo "FAIL: $*" >&2
    exit 1
}

# FAKE_API_DOWN=true fails every call. The fake sleep removes the wait between the attempts.
mkdir -p "$TEST_ROOT/bin"
cat >"$TEST_ROOT/bin/curl" <<'FAKE'
#!/usr/bin/env bash
echo call >>"$FAKE_CALLS"
[ "${FAKE_API_DOWN:-false}" = true ] && exit 6
echo "$FAKE_REPLY"
FAKE
printf '#!/usr/bin/env bash\n' >"$TEST_ROOT/bin/sleep"
chmod +x "$TEST_ROOT/bin/curl" "$TEST_ROOT/bin/sleep"
export PATH="$TEST_ROOT/bin:$PATH"
export FAKE_CALLS="$TEST_ROOT/calls"
unset CHECK_PROMPT_ACTIONS

SUPPORTED='{"es": ["9.7.0"], "kbn_universal": ["9.6.0", "9.5.9", "9.1.4", "8.19.26"]}'

# assert_decision <expected> <version> <reason on stderr> <case name>
assert_decision() {
    local expected=$1 version=$2 reason=$3 case_name=$4 actual
    : >"$FAKE_CALLS"
    actual=$("$TOOL" "$version" 2>"$TEST_ROOT/stderr") || fail "$case_name: the script failed: $(cat "$TEST_ROOT/stderr")"
    [ "$actual" = "$expected" ] || fail "$case_name: expected '$expected', got '$actual'"
    grep -qF "$reason" "$TEST_ROOT/stderr" || fail "$case_name: no reason '$reason' on stderr"
    echo "ok: $case_name"
}

export FAKE_REPLY="$SUPPORTED"
assert_decision false 9.6.0 "supports Kibana 9.6" "a supported version"
assert_decision false 9.6.1 "supports Kibana 9.6" "a new patch of a supported minor"
assert_decision true 9.7.0 "does not support Kibana 9.7" "a new minor, which only the ES plugin supports"
assert_decision true 9.10.0 "does not support Kibana 9.10" "9.10 is not 9.1"

FAKE_REPLY='{"kbn_universal": ["9.10.0"]}'
assert_decision true 9.1.0 "does not support Kibana 9.1" "9.1 is not 9.10"

FAKE_API_DOWN=true assert_decision true 9.6.0 "no usable answer" "the API does not answer"
[ "$(wc -l <"$FAKE_CALLS")" -gt 1 ] || fail "the API does not answer: no second attempt"

FAKE_REPLY='{"es": ["9.6.0"]}'
assert_decision true 9.6.0 "no usable answer" "the reply has no kbn_universal"
FAKE_REPLY='{"kbn_universal": []}'
assert_decision true 9.6.0 "no usable answer" "the reply has an empty kbn_universal"
FAKE_REPLY='<html>Bad gateway</html>'
assert_decision true 9.6.0 "no usable answer" "the reply is not JSON"

FAKE_REPLY="$SUPPORTED"
CHECK_PROMPT_ACTIONS=true assert_decision true 9.6.0 "CHECK_PROMPT_ACTIONS=true" "CHECK_PROMPT_ACTIONS=true forces the test"
[ ! -s "$FAKE_CALLS" ] || fail "CHECK_PROMPT_ACTIONS=true forces the test: the script called the API"

echo "All is-new-kibana-minor tests passed"
