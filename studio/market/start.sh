#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/env.sh"
: "${CB_MARKET_SECRET:?CB_MARKET_SECRET must be passed by the local server}"
if [[ ! -x "$MKT/market" || ! -f "$MKT/public/admin.js" || ! -f "$MKT/public/operations.js" ]]; then bash "$HERE/build.sh"; fi
bash "$HERE/db.sh"
cd "$MKT"
exec ./market
