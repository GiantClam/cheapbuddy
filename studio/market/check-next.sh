#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/env.sh"
bash "$HERE/db.sh"
python3 "$HERE/prepare.py" runtime
export MARKET_BUILD="$MKT"
mkdir -p "$EVIDENCE/next"
cd "$MKT/runtime"
go test -timeout 10m -count=1 -v -skip '^TestScreens$' ./cmd/cheapbuddy-market "$@" | tee "$EVIDENCE/next/check.log"
