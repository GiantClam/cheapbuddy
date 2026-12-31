#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/env.sh"
unset MARKET_V09 MARKET_OPS MARKET_RETEST MARKET_CHECK_QUOTES MARKET_A16_RETAKE MARKET_A16_PROBE MARKET_A16_DENIED
export MARKET_BUILD="$MKT" MARKET_SCREENSHOTS=1 MARKET_A16=1 PYTHONDONTWRITEBYTECODE=1
cd "$MKT/runtime/cmd/cheapbuddy-market"
case "$1" in
  operations) export MARKET_OPS=1 MARKET_A16_DETAIL=1 MARKET_A16_RETAKE=1;;
  screens) export MARKET_A16_DETAIL=1 ;;
  denial) export MARKET_OPS=1 MARKET_A16_DENIED=1 ;;
  *) exit 1 ;;
esac
if [[ ! -x "$MKT/audit-test" ]];then go test -c -o "$MKT/audit-test" .;fi
"$MKT/audit-test" -test.count=1 -test.timeout=10m -test.v -test.run '^TestScreens$' | tee "$EVIDENCE/review/detail-$1.log"
