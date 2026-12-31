#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/env.sh"
unset MARKET_V09 MARKET_OPS MARKET_RETEST MARKET_CHECK_QUOTES MARKET_A16_RETAKE
export MARKET_BUILD="$MKT" MARKET_SCREENSHOTS=1 MARKET_A16=1 PYTHONDONTWRITEBYTECODE=1
cd "$MKT/runtime/cmd/cheapbuddy-market"
export MARKET_A16_PROBE="$1"
case "$1" in
 V09-10-en-390) export MARKET_V09=1 ;;
 V09-21-zh-CN-desktop|V10-02-en-desktop) ;;
 *) exit 1 ;;
esac
if [[ ! -x "$MKT/audit-test" ]];then go test -c -o "$MKT/audit-test" .;fi
"$MKT/audit-test" -test.count=1 -test.timeout=5m -test.v -test.run '^TestScreens$' | tee "$EVIDENCE/review/probe-$1.log"
