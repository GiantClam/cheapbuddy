#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/env.sh"
bash "$HERE/db.sh"
python3 "$HERE/prepare.py" runtime
export MARKET_BUILD="$MKT"
cd "$MKT/runtime"
if [[ ${1:-} == screens ]];then
 export MARKET_SCREENSHOTS=1
 go test -timeout 30m -count=1 -v -run '^TestScreens$' ./cmd/cheapbuddy-market | tee "$EVIDENCE/screens-${MARKET_RETEST:+recheck-}${MARKET_PRETHEME:+pretheme-}${MARKET_OPS:+ops-}${MARKET_V09:-0}.log"
else
 go test -count=1 -v -skip '^TestScreens$' ./cmd/cheapbuddy-market | tee "$EVIDENCE/market-adapted.log"
 sed -n '/^=== RUN   TestDelivery/,/^--- PASS: TestDelivery/p' "$EVIDENCE/market-adapted.log" > "$EVIDENCE/delivery.log"
 test "$(grep -c '^--- PASS: TestDelivery' "$EVIDENCE/delivery.log")" = 3
 if grep -Eq 'MARKET_DELIVERY_(UNBOUND|SPOOL_FAILED|LOG_FAILED)' "$EVIDENCE/market-adapted.log"; then exit 1; fi
fi
