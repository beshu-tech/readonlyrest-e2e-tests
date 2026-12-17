#!/usr/bin/env bash
# Tests for ci/targeted-e2e-lib.sh.

set -euo pipefail

SCRIPT_DIR=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
LIB="$SCRIPT_DIR/../../../ci/targeted-e2e-lib.sh"
TEST_ROOT=$(mktemp -d)
trap 'rm -rf "$TEST_ROOT"' EXIT

fail() {
  echo "FAIL: $*" >&2
  exit 1
}

assert_contains() { grep -qF -- "$1" "$2" || fail "'$1' not in $2: $(cat "$2")"; }
assert_not_contains() { ! grep -qF -- "$1" "$2" || fail "'$1' in $2: $(cat "$2")"; }

# Stubs for gh and sleep. The E2E_STUB_* variables set the scenario. Each gh call goes to
# $E2E_STUB_ROOT/gh.log, with the token gh got. The run has the e2e-summary artifact only when
# E2E_STUB_ARTIFACT is ok. E2E_STUB_BRANCHES lists the branches of the e2e repo, or is error. The
# first E2E_STUB_BRANCH_FAILS branch checks answer 500.
write_stubs() {
  cat > "$1" <<'EOF'
sleep() { echo "sleep $*" >> "$E2E_STUB_ROOT/sleep.log"; }
gh() {
  printf 'token=%s gh %s\n' "$GH_TOKEN" "$*" >> "$E2E_STUB_ROOT/gh.log"
  case "$1 $2" in
    'api repos/beshu-tech/readonlyrest-e2e-tests/branches/'*)
      local encoded=${2##*/branches/}
      if [ "$E2E_STUB_BRANCHES" = error ] ||
        [ "$(grep -c ' gh api repos/.*/branches/' "$E2E_STUB_ROOT/gh.log")" -le "$E2E_STUB_BRANCH_FAILS" ]; then
        echo 'gh: Server Error (HTTP 500)' >&2
        return 1
      fi
      printf '%s\n' $E2E_STUB_BRANCHES | grep -qxF -- "$(printf '%b' "${encoded//%/\\x}")" && return 0
      echo 'gh: Branch not found (HTTP 404)' >&2
      return 1 ;;
    'workflow run')
      # The Nth dispatch gets the Nth answer of the list. Later dispatches repeat the last one.
      local answers i
      read -ra answers <<< "$E2E_STUB_DISPATCH"
      i=$(( $(grep -c ' gh workflow run ' "$E2E_STUB_ROOT/gh.log") - 1 ))
      [ "$i" -lt "${#answers[@]}" ] || i=$(( ${#answers[@]} - 1 ))
      case "${answers[$i]}" in
        ok) echo 'Created workflow_dispatch event'; return 0 ;;
        net) echo 'Post "https://api.github.com/x": read tcp: connection reset by peer' >&2 ;;
        500) echo 'could not create workflow dispatch event: HTTP 500 (https://api.github.com/x)' >&2 ;;
        429) echo 'could not create workflow dispatch event: HTTP 429: API rate limit exceeded for installation ID 1. (https://api.github.com/x)' >&2 ;;
        403-rate-limit) echo 'could not create workflow dispatch event: HTTP 403: You have exceeded a secondary rate limit. Please wait a few minutes before you try again. (https://api.github.com/x)' >&2 ;;
        *) echo "could not create workflow dispatch event: HTTP ${answers[$i]}: Resource not accessible by integration (https://api.github.com/x)" >&2 ;;
      esac
      return 1 ;;
    'run list')
      # error: every lookup fails. late:N: the run is listed from the Nth lookup on.
      local lookups
      lookups=$(grep -c ' gh run list ' "$E2E_STUB_ROOT/gh.log")
      if [ "$E2E_STUB_LOOKUP" = error ]; then
        echo 'HTTP 403: API rate limit exceeded for user ID 1.' >&2
        return 1
      fi
      # An old run with the title, and a new run with the title of a run-name without the env.
      local runs='{"databaseId":1,"url":"https://example.invalid/run/1","createdAt":"2000-01-01T00:00:00Z","displayTitle":"Targeted E2E 9.1.0 docker run-321-2"}'
      runs+=',{"databaseId":2,"url":"https://example.invalid/run/2","createdAt":"2999-01-01T00:00:00Z","displayTitle":"Targeted E2E 9.1.0 run-321-2"}'
      if [ "$E2E_STUB_LOOKUP" = ok ] || { [[ "$E2E_STUB_LOOKUP" == late:* ]] && [ "$lookups" -ge "${E2E_STUB_LOOKUP#late:}" ]; }; then
        runs+=',{"databaseId":77,"url":"https://example.invalid/run/77","createdAt":"2999-01-01T00:00:00Z","displayTitle":"Targeted E2E 9.1.0 docker run-321-2"}'
      fi
      # Run 77 is in progress. GitHub leaves such a run out of a list with --created, so the stub
      # does too.
      if printf '%s\n' "$@" | grep -qx -- --created; then
        echo "[$runs]" | jq -c '[.[] | select(.databaseId != 77)]'
      else
        echo "[$runs]"
      fi ;;
    'run view')
      # The Nth read gives the Nth state of the list. Later reads repeat the last one. gh applies
      # --jq itself, so the stub runs the filter of the lib on the JSON.
      local states i filter
      filter=$(printf '%s\n' "$@" | grep -A1 -x -- --jq | tail -1)
      read -ra states <<< "$E2E_STUB_STATES"
      i=$(( $(grep -c ' gh run view ' "$E2E_STUB_ROOT/gh.log") - 1 ))
      [ "$i" -lt "${#states[@]}" ] || i=$(( ${#states[@]} - 1 ))
      case "${states[$i]}" in
        flaky) echo 'HTTP 502: Bad Gateway' >&2; return 1 ;;
        running) echo '{"status":"in_progress","conclusion":""}' | jq -r "$filter" ;;
        *) printf '{"status":"completed","conclusion":"%s"}\n' "${states[$i]}" | jq -r "$filter" ;;
      esac ;;
    'run download')
      # gh writes the files of the artifact into the -D directory.
      if [ "$E2E_STUB_ARTIFACT" = ok ] && [ "$*" = "run download 77 -R beshu-tech/readonlyrest-e2e-tests -n e2e-summary -D $9" ]; then
        printf '### E2E: ELK 9.1.0 on docker\nspec table\n' > "$9/e2e-summary.md"
        return 0
      fi
      echo 'no valid artifacts found to download' >&2
      return 1 ;;
    *) return 99 ;;
  esac
}
EOF
}

# Runs dispatch_targeted_e2e_run in a new bash -e, as a caller job does, with the stubs above.
# Writes the output and then status=<return code> to $root/out. The E2E_STUB_* variables of the
# caller go through; the others get the values of a passing run. The wait stops after 10 s, so a
# state that never ends cannot hang the test.
run_with_stubs() {
  local status=0
  : > "$root/gh.log"
  : > "$root/sleep.log"
  E2E_STUB_ROOT="$root" \
  E2E_TEST_ELK="${E2E_TEST_ELK:-9.1.0}" \
  E2E_STUB_DISPATCH="${E2E_STUB_DISPATCH:-ok}" \
  E2E_STUB_LOOKUP="${E2E_STUB_LOOKUP:-ok}" \
  E2E_STUB_STATES="${E2E_STUB_STATES:-success}" \
  E2E_STUB_ARTIFACT="${E2E_STUB_ARTIFACT:-ok}" \
  E2E_STUB_BRANCHES="${E2E_STUB_BRANCHES-feature/test epic/base}" \
  E2E_STUB_BRANCH_FAILS="${E2E_STUB_BRANCH_FAILS:-0}" \
  E2E_TEST_TARGET="${E2E_TEST_TARGET-feature/test}" \
  E2E_WAIT_TIMEOUT_SECONDS="${E2E_WAIT_TIMEOUT_SECONDS:-10}" \
  ROR_RUN_SUMMARY_FILE="$root/summary.md" \
  ROR_GH_TOKEN=test-token \
  GH_TOKEN='' \
    bash -e -c '
      source "$1"
      source "$2"
      dispatch_targeted_e2e_run "$E2E_TEST_ELK" "$E2E_TEST_TARGET" epic/base run-321-2
    ' _ "$LIB" "$root/stubs.sh" > "$root/out" 2>&1 || status=$?
  echo "status=$status" >> "$root/out"
}

# A pass, after a running state and a failed read that a new read can fix. Both branches go to the
# workflow, which picks its own branch. Every gh call has the token. The table is in the log and on
# the run summary, under the link.
test_follows_a_passing_run_to_the_end() {
  local root="$TEST_ROOT/pass"
  mkdir -p "$root" && write_stubs "$root/stubs.sh"
  : > "$root/summary.md"
  E2E_STUB_STATES='running flaky success' run_with_stubs
  assert_contains 'status=0' "$root/out"
  assert_contains '>>> E2E passed: ELK 9.1.0' "$root/out"
  [ "$(grep -c ' gh workflow run ' "$root/gh.log")" -eq 1 ] || fail "dispatches: $(cat "$root/gh.log")"
  assert_contains 'token=test-token gh workflow run targeted-e2e-tests.yml -R beshu-tech/readonlyrest-e2e-tests -f elk_version=9.1.0 -f env=docker -f mode=dev -f ror_es_version=run-321-2 -f ror_kbn_version=run-321-2 -f target_branch=feature/test -f fallback_branch=epic/base' "$root/gh.log"
  [ "$(grep -c ' gh run view 77 -R beshu-tech/readonlyrest-e2e-tests ' "$root/gh.log")" -eq 3 ] || \
    fail "run reads: $(cat "$root/gh.log")"
  ! grep -qv '^token=test-token gh ' "$root/gh.log" || fail "gh without ROR_GH_TOKEN: $(cat "$root/gh.log")"
  [ "$(tail -3 "$root/out")" = $'### E2E: ELK 9.1.0 on docker\nspec table\nstatus=0' ] || \
    fail "no table in the log: $(cat "$root/out")"
  [ "$(cat "$root/summary.md")" = $'E2E ELK 9.1.0: https://example.invalid/run/77\n### E2E: ELK 9.1.0 on docker\nspec table' ] || \
    fail "summary: $(cat "$root/summary.md")"

  # A summary that cannot be written keeps the result of the run.
  rm -f "$root/summary.md" && mkdir "$root/summary.md"
  run_with_stubs
  assert_contains 'status=0' "$root/out"
  assert_contains "WARN: could not write the run summary to $root/summary.md" "$root/out"
}

# The dispatch sends only the branches that the e2e repo has, in the order the workflow tries them.
# A branch that is not there never reaches the public run, and gives no warning. The check sends
# the name URL-encoded.
test_dispatch_sends_only_branches_of_the_e2e_repo() {
  local root="$TEST_ROOT/branches" case branches target expected
  mkdir -p "$root" && write_stubs "$root/stubs.sh"
  for case in 'feature/test epic/base|feature/test|feature/test,epic/base' \
              'epic/base|feature/test|epic/base,' \
              '|feature/test|develop,' \
              'feature/test|feature/test|feature/test,' \
              'feature/test epic/base||,'; do
    IFS='|' read -r branches target expected <<< "$case"
    E2E_STUB_BRANCHES="$branches" E2E_TEST_TARGET="$target" run_with_stubs
    assert_contains 'status=0' "$root/out"
    [[ "$(grep ' gh workflow run ' "$root/gh.log")" == *"-f target_branch=${expected%,*} -f fallback_branch=${expected#*,}" ]] ||
      fail "branches '$branches', target '$target': $(cat "$root/gh.log")"
    assert_not_contains 'cannot check' "$root/out"
    if [ -n "$target" ] && [[ " $branches " != *" $target "* ]]; then
      ! grep ' gh workflow run ' "$root/gh.log" | grep -qF -- "$target" || fail "'$target' sent: $(cat "$root/gh.log")"
    fi
  done
  E2E_STUB_BRANCHES='' run_with_stubs
  assert_contains ' gh api repos/beshu-tech/readonlyrest-e2e-tests/branches/feature%2Ftest ' "$root/gh.log"
  E2E_TEST_TARGET='' run_with_stubs
  assert_not_contains ' gh api ' "$root/gh.log"
}

# A failed branch check gets another attempt, 10 s, 20 s and then 40 s later. 4 failed attempts stop
# the run before the dispatch, because a wrong tests branch can pass without the tests of the change.
test_a_failed_branch_check_stops_the_dispatch() {
  local root="$TEST_ROOT/branch-check"
  mkdir -p "$root" && write_stubs "$root/stubs.sh"
  E2E_STUB_BRANCH_FAILS=1 run_with_stubs
  assert_contains 'status=0' "$root/out"
  assert_contains '-f target_branch=feature/test -f fallback_branch=epic/base' "$root/gh.log"
  assert_not_contains 'cannot check' "$root/out"

  E2E_STUB_BRANCHES=error run_with_stubs
  assert_contains 'status=3' "$root/out"
  [ "$(grep -c ' gh api repos/.*/branches/' "$root/gh.log")" -eq 4 ] || fail "branch checks: $(cat "$root/gh.log")"
  [ "$(tr '\n' ' ' < "$root/sleep.log")" = 'sleep 10 sleep 20 sleep 40 ' ] || fail "delays: $(cat "$root/sleep.log")"
  assert_contains "ERROR: cannot check the e2e tests branch 'feature/test' after 4 attempts: gh: Server Error (HTTP 500)" \
    "$root/out"
  assert_contains 'ERROR: cannot check the branches of beshu-tech/readonlyrest-e2e-tests, so no e2e run starts.' "$root/out"
  assert_not_contains ' gh workflow run ' "$root/gh.log"
}

# Bad arguments stop before any gh call.
test_bad_arguments_stop_before_the_dispatch() {
  local root="$TEST_ROOT/args"
  mkdir -p "$root" && write_stubs "$root/stubs.sh"
  E2E_TEST_ELK=9.1 run_with_stubs
  assert_contains 'status=2' "$root/out"
  assert_contains 'Invalid ELK version format. Expected format: X.Y.Z' "$root/out"
  [ ! -s "$root/gh.log" ] || fail "calls with a bad version: $(cat "$root/gh.log")"

  local status=0
  bash -c 'source "$1"; dispatch_targeted_e2e_run 9.1.0 a b ""' _ "$LIB" > "$root/out" 2>&1 || status=$?
  [ "$status" -eq 1 ] || fail "an empty run tag returned $status"

  status=0
  ROR_GH_TOKEN='' bash -c 'source "$1"; dispatch_targeted_e2e_run 9.1.0 a b run-1' _ "$LIB" > "$root/out" 2>&1 || status=$?
  [ "$status" -eq 2 ] || fail "no token returned $status"
  assert_contains 'ERROR: ROR_GH_TOKEN is not set.' "$root/out"
}

# A 5xx answer, a network error and a rate limit get another attempt, 10 s and then 20 s later, and
# no permission hint. 4 failed attempts stop the dispatch, and no log line shows the token.
test_dispatch_retries_what_can_change() {
  local root="$TEST_ROOT/retry"
  mkdir -p "$root" && write_stubs "$root/stubs.sh"
  E2E_STUB_DISPATCH='500 net ok' run_with_stubs
  assert_contains 'status=0' "$root/out"
  [ "$(grep -c ' gh workflow run ' "$root/gh.log")" -eq 3 ] || fail "dispatches: $(cat "$root/gh.log")"
  assert_contains 'could not create workflow dispatch event: HTTP 500 (https://api.github.com/x)' "$root/out"
  assert_contains 'Attempt 1/4 failed, retrying in 10s...' "$root/out"
  assert_contains 'connection reset by peer' "$root/out"
  assert_contains 'Attempt 2/4 failed, retrying in 20s...' "$root/out"
  assert_not_contains 'needs actions:write' "$root/out"
  [ "$(grep '^sleep [0-9]*$' "$root/sleep.log" | head -2 | tr '\n' ' ')" = 'sleep 10 sleep 20 ' ] || \
    fail "delays: $(cat "$root/sleep.log")"

  E2E_STUB_DISPATCH=500 run_with_stubs
  assert_contains 'status=3' "$root/out"
  [ "$(grep -c ' gh workflow run ' "$root/gh.log")" -eq 4 ] || fail "dispatches: $(cat "$root/gh.log")"
  assert_contains 'ERROR: the dispatch failed after 4 attempts.' "$root/out"
  assert_not_contains 'test-token' "$root/out"
  assert_not_contains ' gh run ' "$root/gh.log"

  local rate_limit
  for rate_limit in 429 403-rate-limit; do
    E2E_STUB_DISPATCH="$rate_limit ok" run_with_stubs
    assert_contains 'status=0' "$root/out"
    [ "$(grep -c ' gh workflow run ' "$root/gh.log")" -eq 2 ] || fail "dispatches after $rate_limit: $(cat "$root/gh.log")"
    assert_contains 'rate limit' "$root/out"
    assert_not_contains 'needs actions:write' "$root/out"
  done
}

# A token without access gets 401, 403 or 404: one attempt, and the permission hint. Another 4xx
# gets one attempt and no hint.
test_dispatch_stops_at_an_answer_that_does_not_change() {
  local root="$TEST_ROOT/no-retry" status
  mkdir -p "$root" && write_stubs "$root/stubs.sh"
  for status in 401 403 404; do
    E2E_STUB_DISPATCH="$status ok" run_with_stubs
    assert_contains 'status=3' "$root/out"
    [ "$(grep -c ' gh workflow run ' "$root/gh.log")" -eq 1 ] || fail "dispatches after $status: $(cat "$root/gh.log")"
    assert_contains "HTTP $status: Resource not accessible by integration" "$root/out"
    assert_contains 'ERROR: ROR_GH_TOKEN needs actions:write on beshu-tech/readonlyrest-e2e-tests.' "$root/out"
    assert_contains 'ERROR: the dispatch failed, and another attempt gives the same result.' "$root/out"
    assert_not_contains ' gh run ' "$root/gh.log"
  done
  E2E_STUB_DISPATCH='422 ok' run_with_stubs
  assert_contains 'status=3' "$root/out"
  [ "$(grep -c ' gh workflow run ' "$root/gh.log")" -eq 1 ] || fail "dispatches after 422: $(cat "$root/gh.log")"
  assert_not_contains 'needs actions:write' "$root/out"
}

# No recent run with the title: an old one, and one from a run-name line without the env. The
# lookup asks 36 times (3 minutes), then points at the run-name line. Nothing goes on the run summary.
# A run that GitHub lists late is still found. A lookup that keeps failing shows the gh error.
test_a_run_that_cannot_be_found_stops_the_wait() {
  local root="$TEST_ROOT/lookup"
  mkdir -p "$root" && write_stubs "$root/stubs.sh"
  : > "$root/summary.md"
  E2E_STUB_LOOKUP=none run_with_stubs
  assert_contains 'status=4' "$root/out"
  assert_contains "no run titled 'Targeted E2E 9.1.0 docker run-321-2' was found" "$root/out"
  assert_contains "Check the run-name line of targeted-e2e-tests.yml on the default branch of that repo." "$root/out"
  [ "$(grep -c ' gh run list ' "$root/gh.log")" -eq 36 ] || fail "run lookups: $(cat "$root/gh.log")"
  assert_not_contains ' gh run view ' "$root/gh.log"
  assert_not_contains 'The last failed run lookup said:' "$root/out"
  [ ! -s "$root/summary.md" ] || fail "summary without a run: $(cat "$root/summary.md")"

  E2E_STUB_LOOKUP=late:20 run_with_stubs
  assert_contains 'status=0' "$root/out"
  [ "$(grep -c ' gh run list ' "$root/gh.log")" -eq 20 ] || fail "run lookups: $(cat "$root/gh.log")"

  E2E_STUB_LOOKUP=error run_with_stubs
  assert_contains 'status=4' "$root/out"
  assert_contains 'The last failed run lookup said:' "$root/out"
  assert_contains 'HTTP 403: API rate limit exceeded for user ID 1.' "$root/out"
}

# Each other end of the wait has its own return code. A failed run shows its table too.
test_each_end_of_the_wait_has_its_code() {
  local root="$TEST_ROOT/ends"
  mkdir -p "$root" && write_stubs "$root/stubs.sh"
  : > "$root/summary.md"
  E2E_STUB_STATES='running failure' run_with_stubs
  assert_contains 'status=5' "$root/out"
  assert_contains 'ERROR: E2E failure: https://example.invalid/run/77' "$root/out"
  assert_contains 'spec table' "$root/summary.md"

  : > "$root/summary.md"
  E2E_STUB_ARTIFACT=none run_with_stubs
  assert_contains 'status=0' "$root/out"
  assert_contains "WARN: no per-spec table: the e2e run has no 'e2e-summary' artifact. See https://example.invalid/run/77" "$root/out"
  [ "$(cat "$root/summary.md")" = 'E2E ELK 9.1.0: https://example.invalid/run/77' ] || \
    fail "summary without a table: $(cat "$root/summary.md")"

  E2E_STUB_STATES=running E2E_WAIT_TIMEOUT_SECONDS=0 run_with_stubs
  assert_contains 'status=6' "$root/out"
  assert_contains 'ERROR: E2E still running after 0s: https://example.invalid/run/77' "$root/out"

  # A good read between failed reads starts the count again.
  E2E_STUB_STATES='flaky flaky flaky flaky flaky flaky flaky flaky flaky running flaky' \
    E2E_WAIT_TIMEOUT_SECONDS=6000 run_with_stubs
  assert_contains 'status=7' "$root/out"
  assert_contains 'ERROR: cannot read the e2e run (10 failed reads in a row): https://example.invalid/run/77' "$root/out"
  assert_contains 'HTTP 502: Bad Gateway' "$root/out"
  [ "$(grep -c ' gh run view 77 ' "$root/gh.log")" -eq 20 ] || fail "run reads: $(cat "$root/gh.log")"
}

for t in $(declare -F | awk '{print $3}' | grep '^test_'); do
  "$t"
  echo "ok - $t"
done
