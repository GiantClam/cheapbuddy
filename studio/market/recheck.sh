#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/env.sh"
export MARKET_RETEST=1
bash "$HERE/check.sh" screens
MARKET_OPS=1 bash "$HERE/check.sh" screens
MARKET_V09=1 bash "$HERE/check.sh" screens
