#!/usr/bin/env bash
# is-new-kibana-minor.sh <Kibana version>
# Prints true when the released ROR plugin does not support the minor of this Kibana version yet,
# and false when it does. The reason goes to stderr. CHECK_PROMPT_ACTIONS=true gives true always.
#
# Without a usable answer of the ROR API the result is true: an unnecessary check costs a minute,
# but a skipped check is not visible.
set -euo pipefail

ROR_API="https://api.beshu.tech/list_es_versions"

main() {
  local version=${1:-} minor supported_minors
  if [[ ! "$version" =~ ^([0-9]+\.[0-9]+)\. ]]; then
    echo "usage: is-new-kibana-minor.sh <Kibana version>" >&2
    exit 1
  fi
  minor=${BASH_REMATCH[1]}

  if [ "${CHECK_PROMPT_ACTIONS:-}" = true ]; then
    decide true "CHECK_PROMPT_ACTIONS=true"
  elif ! supported_minors=$(retry 2 fetch "$ROR_API" | minors_of_kibana_plugin); then
    decide true "the ROR API gives no usable answer"
  elif grep -qxF "$minor" <<< "$supported_minors"; then
    decide false "the released ROR plugin supports Kibana $minor"
  else
    decide true "the released ROR plugin does not support Kibana $minor"
  fi
}

decide() {
  echo "New Kibana minor: $1 ($2)" >&2
  echo "$1"
}

fetch() {
  curl -fsS --connect-timeout 5 --max-time 10 "$1"
}

# Fails when the answer lists no Kibana version.
minors_of_kibana_plugin() {
  jq -er '.kbn_universal | select(length > 0) | .[] | split(".")[0:2] | join(".")'
}

# shellcheck source=../environments/common/retry.sh
source "$(dirname "${BASH_SOURCE[0]}")/../environments/common/retry.sh"

main "$@"
