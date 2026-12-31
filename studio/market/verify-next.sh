#!/usr/bin/env bash
# Run after build.sh and the Studio workbench build. Never restart port 4780.
set -eu -o pipefail
source "$(dirname "$0")/env.sh"
mkdir -p "$EVIDENCE/next"
unset MARKET_PRETHEME MARKET_RETEST MARKET_V09 MARKET_SCREENSHOTS MKT_CAPTURE_MODE
node "$HERE/build-ui.cjs" operations
node "$HERE/build-skills.cjs"
export MARKET_BUILD="$MKT"
MKT_NEXT_CAPTURE=1 bash "$HERE/check-next.sh"
(
  cd "$MKT/runtime"
  MARKET_SCREENSHOTS=1 MARKET_V09=1 MARKET_CHECK_QUOTES=1 go test -timeout 5m -count=1 -v -run '^TestScreens$' ./cmd/cheapbuddy-market | tee "$EVIDENCE/next/quotes.log"
)
python3 "$HERE/next-report.py"
