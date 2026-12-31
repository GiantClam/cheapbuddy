#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/env.sh"
cd "$MKT"
if [[ ! -x "$MKT/go/bin/go" && "$(uname -sm)" == "Darwin arm64" ]]; then
  curl -fsSL --retry 2 --max-time 180 https://go.dev/dl/go1.26.12.darwin-arm64.tar.gz -o go-download.tar.gz
  echo '8b4ad658d0e26c675a8ea1577dd19720e0abaa71d1b74745fb780e271889674d  go-download.tar.gz' | shasum -a 256 -c -
  tar -xzf go-download.tar.gz
  rm go-download.tar.gz
fi
cp "$HERE/package.json" "$MKT/"
if [[ ! -x "$PG_BIN/postgres" || ! -d "$MKT/node_modules/recharts" ]]; then
  npm install --ignore-scripts --no-save
fi
python3 "$HERE/prepare.py" runtime
node "$HERE/build-ui.cjs"
cd "$MKT/runtime"
go build -o "$MKT/market" ./cmd/cheapbuddy-market
