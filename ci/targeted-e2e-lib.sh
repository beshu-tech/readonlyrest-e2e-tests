# shellcheck shell=bash
# Starts the suite in this repo for a plugin repo, and follows that run: the delegated E2E mode.
# The caller has the dev images of both plugins in the registry under one run tag. This file
# dispatches .github/workflows/targeted-e2e-tests.yml against them, waits for the run, and shows its
# per-spec table.
#
# Sourced, not executed. Sets no shell option. Needs `gh` and `jq`.
#
# CONTRACT FOR CALLERS IN OTHER REPOS
# The ROR ES repo and the ROR KBN repo clone this repo, source this file, and call
# dispatch_targeted_e2e_run. The steps inside the function are not part of the contract.
#
# A caller supplies:
#   * ROR_GH_TOKEN: a token that dispatches a workflow in this repo and reads its runs.
#   * the dev images <elk version>-ror-<run tag> of both plugins, in the registry that the workflow
#     pulls from (ci/prebuild-images-lib.sh names it).
#   * optional: E2E_WAIT_TIMEOUT_SECONDS (default 6000). Keep it under the timeout of the job.
#   * optional: ROR_RUN_SUMMARY_FILE. The function adds the run link and the per-spec table to it.
#
# In return, dispatch_targeted_e2e_run returns 0 only when the run passed.

E2E_TESTS_GH_REPO="${E2E_TESTS_GH_REPO:-beshu-tech/readonlyrest-e2e-tests}"
E2E_TARGETED_WORKFLOW="targeted-e2e-tests.yml"

# The artifact in which the targeted workflow gives the per-spec table. Change this value and the
# upload step of that workflow together.
E2E_SUMMARY_ARTIFACT="e2e-summary"

# The stack the suite runs on. It is in the title too, so a docker and an eck run of one version and
# tag cannot be taken for each other.
E2E_ENV="docker"

# Echoes the title that the run-name line of the targeted workflow gives a run:
#   run-name: Targeted E2E ${{ inputs.elk_version }} ${{ inputs.env }} ${{ inputs.ror_kbn_version }}
# The caller finds its run by it. Change this function and that line together.
# Usage: e2e_targeted_run_title <elk version> <env> <run tag>
e2e_targeted_run_title() { echo "Targeted E2E $1 $2 $3"; }

# Says why, and returns 2, when the ELK version $1 is not X.Y.Z or X.Y.Z-suffix.
_targeted_e2e_valid_elk_version() {
  [[ $1 =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[a-zA-Z0-9]+)?$ ]] && return 0
  echo "Invalid ELK version format. Expected format: X.Y.Z"
  return 2
}

# Echoes "<run id> <run url>" of the newest targeted run with the title $1, from the last two
# minutes. Returns 1 when no run matches, and then shows the last gh error on stderr.
_targeted_e2e_locate_run() {
  # A dispatch does not return a run id, so the title and the time find the run. The two minutes
  # also cover a clock difference between this host and GitHub. jq applies the time filter: the
  # --created filter of GitHub leaves out runs that are not completed.
  local RUN SINCE ERR
  SINCE=$(date -u -d '-120 seconds' +%Y-%m-%dT%H:%M:%SZ) || return 1
  ERR=$(mktemp) || return 1
  # GitHub can list a new run more than a minute after the dispatch.
  for _ in {1..36}; do
    sleep 5
    RUN=$(GH_TOKEN="$ROR_GH_TOKEN" gh run list -R "$E2E_TESTS_GH_REPO" --workflow "$E2E_TARGETED_WORKFLOW" \
      --limit 100 --json databaseId,url,createdAt,displayTitle 2>"$ERR.read" |
      jq -r --arg title "$1" --arg since "$SINCE" \
        '[.[] | select(.createdAt >= $since and .displayTitle == $title)] | sort_by(.createdAt)
         | last // empty | "\(.databaseId) \(.url)"' 2>/dev/null) || true
    [ -s "$ERR.read" ] && mv "$ERR.read" "$ERR"
    if [ -n "$RUN" ]; then
      rm -f "$ERR" "$ERR.read"
      echo "$RUN"
      return 0
    fi
  done
  if [ -s "$ERR" ]; then
    echo "The last failed run lookup said:" >&2
    cat "$ERR" >&2
  fi
  rm -f "$ERR" "$ERR.read"
  return 1
}

# Follows a dispatched run ($1 run id, $2 run url, $3 ELK version) until it ends, or until
# E2E_WAIT_TIMEOUT_SECONDS pass.
# Returns 0 on success, 5 on another conclusion, 6 on the deadline, 7 on the failed reads.
_targeted_e2e_wait_for_run() {
  local ERR STATUS=0
  if ! ERR=$(mktemp); then
    echo "ERROR: no temporary file for the gh errors of the wait: $2"
    return 7
  fi
  _targeted_e2e_follow_run "$@" "$ERR" || STATUS=$?
  rm -f "$ERR"
  return "$STATUS"
}

# The loop of _targeted_e2e_wait_for_run. Writes the gh error of each read to the file $4.
_targeted_e2e_follow_run() {
  local WAIT=${E2E_WAIT_TIMEOUT_SECONDS:-6000} DEADLINE STATE FAILED_READS=0
  DEADLINE=$(( $(date +%s) + WAIT ))
  while :; do
    if STATE=$(GH_TOKEN="$ROR_GH_TOKEN" gh run view "$1" -R "$E2E_TESTS_GH_REPO" --json status,conclusion \
      --jq 'if .status == "completed" then .conclusion else "running" end' 2>"$4"); then
      FAILED_READS=0
    else
      STATE=unknown
      FAILED_READS=$((FAILED_READS + 1))
      # A read that keeps failing has a cause that another read does not fix (a token, a repo name).
      if [ "$FAILED_READS" -ge 10 ]; then
        echo "ERROR: cannot read the e2e run ($FAILED_READS failed reads in a row): $2"
        cat "$4"
        return 7
      fi
    fi
    case "$STATE" in
      success)
        echo ">>> E2E passed: ELK $3"
        return 0 ;;
      running | unknown | "") ;;
      *)
        echo "ERROR: E2E $STATE: $2"
        return 5 ;;
    esac
    if [ "$(date +%s)" -ge "$DEADLINE" ]; then
      echo "ERROR: E2E still ${STATE:-unknown} after ${WAIT}s: $2"
      return 6
    fi
    sleep 30
  done
}

# Shows the table file $1 in the log and adds it to ROR_RUN_SUMMARY_FILE.
_targeted_e2e_show_summary() {
  echo ""
  cat "$1"
  # The table only reports a result, so a failed write gives a warning, not an error.
  if [ -n "${ROR_RUN_SUMMARY_FILE:-}" ]; then
    cat "$1" >> "$ROR_RUN_SUMMARY_FILE" ||
      echo "WARN: could not write the run summary to $ROR_RUN_SUMMARY_FILE"
  fi
}

# Downloads the per-spec table of a dispatched run ($1 run id, $2 run url), and shows it.
_targeted_e2e_show_run_summary() {
  local DIR
  if ! DIR=$(mktemp -d); then
    echo "WARN: no per-spec table: no temporary directory for the '$E2E_SUMMARY_ARTIFACT' artifact. See $2"
    return 0
  fi
  if GH_TOKEN="$ROR_GH_TOKEN" gh run download "$1" -R "$E2E_TESTS_GH_REPO" -n "$E2E_SUMMARY_ARTIFACT" -D "$DIR" \
    >/dev/null 2>&1 && [ -f "$DIR/e2e-summary.md" ]; then
    _targeted_e2e_show_summary "$DIR/e2e-summary.md"
  else
    # The result does not change, because the run page still has the logs.
    echo "WARN: no per-spec table: the e2e run has no '$E2E_SUMMARY_ARTIFACT' artifact. See $2"
  fi
  rm -rf "$DIR"
}

# Echoes the last HTTP status in the gh output in the file $1, or nothing for a network error.
_targeted_e2e_http_status() {
  grep -oE 'HTTP [0-9]{3}' "$1" | tail -1 | cut -d' ' -f2
}

# Returns 0 when another gh call can succeed after the gh output in the file $1.
_targeted_e2e_gh_error_can_change() {
  local STATUS
  STATUS=$(_targeted_e2e_http_status "$1")
  # GitHub answers a rate limit with 429, or with 403 and a message that names the limit.
  if [[ "$STATUS" == 429 ]] || { [[ "$STATUS" == 403 ]] && grep -qi 'rate limit' "$1"; }; then
    return 0
  fi
  # Another 4xx answer does not change. A 5xx answer or a network error (no HTTP status) can.
  [[ "$STATUS" != 4* ]]
}

# Returns 0 when another dispatch can succeed after the gh output in the file $1.
_targeted_e2e_is_dispatch_error_temporary() {
  _targeted_e2e_gh_error_can_change "$1" && return 0
  case "$(_targeted_e2e_http_status "$1")" in
    401|403|404) echo "ERROR: ROR_GH_TOKEN needs actions:write on $E2E_TESTS_GH_REPO." ;;
  esac
  return 1
}

# Dispatches the targeted workflow with the -f <input>=<value> arguments it gets. Makes 4 attempts
# 10 s, 20 s and 40 s apart, while _targeted_e2e_is_dispatch_error_temporary allows another one.
# When GitHub starts a run but answers 5xx, the next attempt starts a second run, and
# _targeted_e2e_locate_run takes the newer one.
_targeted_e2e_dispatch() {
  local OUT ATTEMPT=1 DELAY=10 STATUS
  OUT=$(mktemp) || return 1
  while :; do
    STATUS=0
    # The token is in the environment of gh only, so no log line shows it.
    GH_TOKEN="$ROR_GH_TOKEN" gh workflow run "$E2E_TARGETED_WORKFLOW" -R "$E2E_TESTS_GH_REPO" "$@" \
      >"$OUT" 2>&1 || STATUS=$?
    cat "$OUT"
    if [ "$STATUS" -eq 0 ]; then
      rm -f "$OUT"
      return 0
    fi
    if ! _targeted_e2e_is_dispatch_error_temporary "$OUT"; then
      echo "ERROR: the dispatch failed, and another attempt gives the same result."
      break
    fi
    if [ "$ATTEMPT" -ge 4 ]; then
      echo "ERROR: the dispatch failed after $ATTEMPT attempts."
      break
    fi
    echo "Attempt $ATTEMPT/4 failed, retrying in ${DELAY}s..."
    sleep "$DELAY"
    ATTEMPT=$((ATTEMPT + 1))
    DELAY=$((DELAY * 2))
  done
  rm -f "$OUT"
  return 1
}

# Returns 0 when this repo has the branch $1, 1 when it has not, and 2 when the check fails. Makes 4
# attempts 10 s, 20 s and 40 s apart, while _targeted_e2e_gh_error_can_change allows another one.
_targeted_e2e_has_branch() {
  local OUT ATTEMPT=1 DELAY=10
  [ -n "$1" ] || return 1
  OUT=$(mktemp) || return 2
  while :; do
    # The name is URL-encoded: GitHub reads "develop#x" as the branch develop.
    if GH_TOKEN="$ROR_GH_TOKEN" gh api "repos/$E2E_TESTS_GH_REPO/branches/$(jq -rn --arg b "$1" '$b|@uri')" \
      --silent >"$OUT" 2>&1; then
      rm -f "$OUT"
      return 0
    fi
    if [ "$(_targeted_e2e_http_status "$OUT")" = 404 ]; then
      rm -f "$OUT"
      return 1
    fi
    if ! _targeted_e2e_gh_error_can_change "$OUT" || [ "$ATTEMPT" -ge 4 ]; then
      echo "ERROR: cannot check the e2e tests branch '$1' after $ATTEMPT attempts: $(cat "$OUT")" >&2
      rm -f "$OUT"
      return 2
    fi
    sleep "$DELAY"
    ATTEMPT=$((ATTEMPT + 1))
    DELAY=$((DELAY * 2))
  done
}

# Echoes "<target> <fallback>" for the dispatch: the branches found in this repo, in the order that
# ci/checkout-matching-branch.sh tries them, or `develop` when none is found. Returns 2 when a check
# fails. The run logs here are public, so they must not show a caller branch that is not here. An
# empty target stays empty.
_targeted_e2e_known_branches() {
  local TARGET="" FALLBACK="" STATUS
  [ -n "$1" ] || { echo " "; return 0; }
  STATUS=0
  _targeted_e2e_has_branch "$1" || STATUS=$?
  case "$STATUS" in 0) TARGET=$1 ;; 2) return 2 ;; esac
  if [ "$2" != "$1" ]; then
    STATUS=0
    _targeted_e2e_has_branch "$2" || STATUS=$?
    case "$STATUS" in 0) FALLBACK=$2 ;; 2) return 2 ;; esac
  fi
  if [ -z "$TARGET" ]; then
    TARGET=${FALLBACK:-develop}
    FALLBACK=""
  fi
  echo "$TARGET $FALLBACK"
}

# Runs the suite in this repo against the dev images of a run, follows that run until it ends, and
# shows its per-spec table.
# Usage: dispatch_targeted_e2e_run <elk version> <target branch> <fallback branch> <run tag>
#   target branch   — branch of the caller. The run takes the tests of the branch here that fits it.
#   fallback branch — branch that the change of the caller is based on.
#   run tag         — names the dev images of both plugins.
# Returns: 0 the run passed, 1 usage, 2 a bad argument or no ROR_GH_TOKEN, 3 a failed branch check or
# dispatch, 4 no run found, 5 the run ended in another conclusion, 6 the wait timed out, 7 the run
# could not be read.
dispatch_targeted_e2e_run() {
  if [ "$#" -ne 4 ] || [ -z "$4" ]; then
    echo "Usage: dispatch_targeted_e2e_run <elk version> <target branch> <fallback branch> <run tag>"
    return 1
  fi

  local ELK_VERSION=$1 TARGET_BRANCH=$2 FALLBACK_BRANCH=$3 RUN_TAG=$4
  _targeted_e2e_valid_elk_version "$ELK_VERSION" || return $?
  if [ -z "${ROR_GH_TOKEN:+set}" ]; then
    echo "ERROR: ROR_GH_TOKEN is not set. It dispatches and reads the run in $E2E_TESTS_GH_REPO."
    return 2
  fi

  local TITLE RUN RUN_ID RUN_URL BRANCHES SENT_TARGET SENT_FALLBACK
  TITLE=$(e2e_targeted_run_title "$ELK_VERSION" "$E2E_ENV" "$RUN_TAG")
  # A wrong tests branch can pass without the tests of the change, so a failed check stops the run.
  if ! BRANCHES=$(_targeted_e2e_known_branches "$TARGET_BRANCH" "$FALLBACK_BRANCH"); then
    echo "ERROR: cannot check the branches of $E2E_TESTS_GH_REPO, so no e2e run starts."
    return 3
  fi
  read -r SENT_TARGET SENT_FALLBACK <<< "$BRANCHES"
  echo ">>> Dispatching '$TITLE' to $E2E_TESTS_GH_REPO (branches: $TARGET_BRANCH, ${FALLBACK_BRANCH:-none})"
  echo ">>> Branches sent: ${SENT_TARGET:-none}, ${SENT_FALLBACK:-none}"
  # The workflow logs in to the registry and pulls the dev images from there. It runs from the
  # default branch of this repo.
  _targeted_e2e_dispatch -f elk_version="$ELK_VERSION" -f env="$E2E_ENV" -f mode=dev \
    -f ror_es_version="$RUN_TAG" -f ror_kbn_version="$RUN_TAG" \
    -f target_branch="$SENT_TARGET" -f fallback_branch="$SENT_FALLBACK" || return 3

  if ! RUN=$(_targeted_e2e_locate_run "$TITLE"); then
    echo "ERROR: the e2e run started, but no run titled '$TITLE' was found in $E2E_TESTS_GH_REPO."
    echo "       Check the run-name line of $E2E_TARGETED_WORKFLOW on the default branch of that repo."
    return 4
  fi
  RUN_ID=${RUN%% *}
  RUN_URL=${RUN#* }
  echo ">>> E2E run: $RUN_URL"
  if [ -n "${ROR_RUN_SUMMARY_FILE:-}" ]; then
    echo "E2E ELK $ELK_VERSION: $RUN_URL" >> "$ROR_RUN_SUMMARY_FILE" ||
      echo "WARN: could not write the run summary to $ROR_RUN_SUMMARY_FILE"
  fi

  # A cancelled caller leaves the e2e run going.
  local STATUS=0
  _targeted_e2e_wait_for_run "$RUN_ID" "$RUN_URL" "$ELK_VERSION" || STATUS=$?
  _targeted_e2e_show_run_summary "$RUN_ID" "$RUN_URL"
  return "$STATUS"
}
