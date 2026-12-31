#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/env.sh"
unset MARKET_PRETHEME MARKET_RETEST MARKET_V09 MARKET_OPS MARKET_CHECK_QUOTES MKT_CAPTURE_MODE
export MARKET_BUILD="$MKT" MARKET_SCREENSHOTS=1 MARKET_A16=1 PYTHONDONTWRITEBYTECODE=1
mkdir -p "$EVIDENCE/review"
cd "$MKT/runtime"
run_set(){
  local suite="$1" suffix="" match='^TestScreens$'
  if [[ "$suite" = 'controls' ]];then match='^TestControlsAndReview$|^TestMarketToMediaLifecycle$';fi
  case "$suite" in
    catalog) export MARKET_V09=1;;
    quotes) export MARKET_V09=1 MARKET_CHECK_QUOTES=1;;
    screens) ;;
    operations) export MARKET_OPS=1;;
    controls) export MKT_NEXT_CAPTURE=1;;
    *) echo "Unknown screen set"; exit 1;;
  esac
  if [[ "${MARKET_A16_RETAKE:-0}" == 1 ]]; then suffix='-fixed'; fi
  local log="$EVIDENCE/review/$suite$suffix.log"
  if [[ -x "$MKT/audit-test" && -z "$(find "$HERE" "$MKT/runtime" -type f -name '*.go' -newer "$MKT/audit-test" -print -quit)" ]];then
    (cd cmd/cheapbuddy-market && "$MKT/audit-test" -test.count=1 -test.timeout=10m -test.v -test.run "$match") | tee "$log" >/dev/null
  else
    go test -count=1 -timeout=10m -v -run "$match" ./cmd/cheapbuddy-market | tee "$log" >/dev/null
  fi
}
run_set "$1"
