#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/env.sh"
unset MARKET_RETEST MARKET_V09 MARKET_OPS MARKET_PRETHEME
bash "$HERE/build.sh"
bash "$HERE/verify-source.sh"
bash "$HERE/check-studio.sh"
bash "$HERE/check.sh"
node "$HERE/build-skills.cjs"
MARKET_PRETHEME=1 node "$HERE/build-ui.cjs"
for theme in 1 0; do
  if [[ "$theme" == 1 ]]; then export MARKET_PRETHEME=1; else unset MARKET_PRETHEME; fi
  bash "$HERE/check.sh" screens
  MARKET_V09=1 bash "$HERE/check.sh" screens
  MARKET_OPS=1 bash "$HERE/check.sh" screens
done
bash "$HERE/recheck.sh"
python3 "$HERE/report.py"
