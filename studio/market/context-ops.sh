#!/usr/bin/env bash
# One test database per selected stage. No connection to the persistent user sandbox.
set -euo pipefail
umask 077
source "$(dirname "$0")/env.sh"
out="$ROOT/test-results/context/ops"
stage="${1:-operations}"
unset MARKET_V09 MARKET_OPS MARKET_PRETHEME MARKET_RETEST MARKET_A16_EXTRA MARKET_A16_RETAKE MARKET_A16_PROBE MARKET_A16_DENIED MARKET_A16_DETAIL MARKET_CHECK_QUOTES MARKET_LABEL_CHECK MARKET_SEGMENTS
export MARKET_SCREENSHOTS=1 MARKET_A16=1 MKT_NEXT_CAPTURE=1 MKT_CAPTURE_MODE=access PYTHONDONTWRITEBYTECODE=1
case "$stage" in
 operations) export MARKET_OPS=1;match='^TestScreens$';;
 controls) match='^TestControlsAndReview$';;
 receipt) match='^TestMarketToMediaLifecycle$';;
 *) exit 2;;
esac
test -x "$out/build/context-test"
scratch="$(mktemp -d "$ROOT/.local/op.XXXXXX")"
export PGDATA="$scratch/data" PGSOCK="$scratch/s" MARKET_BUILD="$scratch/.local/market"
mkdir -p "$PGSOCK" "$scratch"/{studio/market,.local/market,test-results/market/review}
cleanup_fixture(){
  if [[ -s "$PGDATA/postmaster.pid" ]]; then "$PG_BIN/pg_ctl" -m fast -w stop >/dev/null || exit 1; fi
  if [[ "$scratch" == "$ROOT/.local/op."* ]]; then rm -rf -- "$scratch"; fi
}
trap cleanup_fixture EXIT
for link in runtime bin;do ln -s "$ROOT/.local/$link" "$scratch/.local/$link"; done
ln -s "$MKT/node_modules" "$MARKET_BUILD/node_modules"
ln -s "$MKT/reference" "$MARKET_BUILD/reference"
ln -s "$out/build/public" "$MARKET_BUILD/public"
for link in bridge fari;do ln -s "$ROOT/studio/$link" "$scratch/studio/$link";done
cp -c "$HERE"/*.{py,mjs,js,ts} "$scratch/studio/market/"
cp -c "$HERE/context-ops.py" "$scratch/studio/market/operations-screens.py"
mv "$scratch/studio/market/control-capture.py" "$scratch/studio/market/capture-base.py"
cp -c "$HERE/context-ops.py" "$scratch/studio/market/control-capture.py"
ln -s "$out" "$scratch/ops"
ln -s "$ROOT/test-results" "$scratch/archives"
"$PG_BIN/initdb" -D "$PGDATA" -U market --encoding=UTF8 --locale=C --auth-local=trust --auth-host=reject --no-sync >/dev/null
port=4786
"$PG_BIN/pg_ctl" -o "-p $port -h '' -k '$PGSOCK' -c max_connections=24" -l "$PGDATA/run.log" -w start >/dev/null
export REPLICATION_TEST_DATABASE_URL="postgres://market@127.0.0.1:$port/postgres?sslmode=disable&host=$(python3 -c 'import urllib.parse,os;print(urllib.parse.quote(os.environ["PGSOCK"],safe=""))')"
cd "$MKT/runtime/cmd/cheapbuddy-market"
"$out/build/context-test" -test.count=1 -test.timeout=10m -test.v -test.run "$match" | tee "$out/$stage.log"
cp -c "$scratch"/test-results/market/review/*.json "$out/" 2>/dev/null || true
