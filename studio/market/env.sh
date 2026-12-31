#!/usr/bin/env bash
# Source from any directory inside or outside the checkout.
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
MKT="$ROOT/.local/market"
SRC="$ROOT/studio/fari/services"
HERE="$ROOT/studio/market"
EVIDENCE="$ROOT/test-results/market"
mkdir -p "$MKT"/{tmp,go-build,modcache,runtime} "$EVIDENCE"
export PATH="$MKT/go/bin:$MKT/node_modules/.bin:/opt/homebrew/bin:$PATH"
export GOMODCACHE="$MKT/modcache" GOCACHE="$MKT/go-build" GOPATH="$MKT/gopath" GOTOOLCHAIN=local GOWORK=off GOFLAGS='-p=4 -buildvcs=false' GOENV=off
export TMPDIR="$MKT/tmp" npm_config_cache="$MKT/npm-cache" npm_config_audit=false npm_config_fund=false
export GOTELEMETRY=off
export PG_BIN="$MKT/node_modules/@embedded-postgres/darwin-arm64/native/bin"
export PGDATA="$MKT/pgdata"
export PGSOCK="$MKT/s"
export REPLICATION_TEST_DATABASE_URL="postgres://market@127.0.0.1:4727/postgres?sslmode=disable&host=$(python3 -c 'import urllib.parse,os;print(urllib.parse.quote(os.environ["PGSOCK"],safe=""))')"
