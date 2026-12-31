#!/usr/bin/env bash
# Reuse the offline TestScreens fixture with an independent database and image set.
set -euo pipefail
umask 077
source "$(dirname "$0")/env.sh"
unset MARKET_V09 MARKET_OPS MARKET_PRETHEME MARKET_RETEST MARKET_A16_EXTRA MARKET_A16_RETAKE MARKET_A16_PROBE MARKET_A16_DENIED MARKET_A16_DETAIL MARKET_CHECK_QUOTES MKT_NEXT_CAPTURE
suite=${1:-screens}
match='^TestScreens$'
case "$suite" in
  catalog) export MARKET_V09=1;;
  quotes) export MARKET_V09=1 MARKET_CHECK_QUOTES=1;;
  denial) export MARKET_OPS=1 MARKET_A16_DENIED=1;;
  operations) export MARKET_OPS=1;;
  screens) ;;
  model-labels) export MKT_NEXT_CAPTURE=1 MKT_CAPTURE_MODE=models; match='^TestControlsAndReview$';;
  controls) export MKT_NEXT_CAPTURE=1; match='^TestControlsAndReview$|^TestMarketToMediaLifecycle$';;
  extra-operations) export MARKET_OPS=1 MARKET_A16_EXTRA=operations;;
  extra-admin|extra-creator|extra-skills) export MARKET_A16_EXTRA="${suite#extra-}";;
  *) echo "Unknown suite"; exit 1;;
esac
export MARKET_BUILD="$MKT" MARKET_SCREENSHOTS=1 MARKET_A16=1 MARKET_SEGMENTS=1 PYTHONDONTWRITEBYTECODE=1
folder="$EVIDENCE/segments"
if [[ "${MARKET_LOCALE_RETEST:-0}" == 1 ]]; then
  if [[ "${MARKET_LABEL_CHECK:-0}" == 1 ]]; then folder="$folder/labels"; else folder="$folder/english"; fi
  test -f "$folder/public/operations.js"
fi
mkdir -p "$folder"
test -x "$MKT/audit-test"
# Keep the socket path below UNIX_PATH_MAX. This never restarts a shared cluster.
export PGSOCK="$EVIDENCE/s$$"
export PGDATA="$folder/pg-$$"
mkdir "$PGSOCK"
cleanup_segment_fixture(){
  if [[ -s "$PGDATA/postmaster.pid" ]]; then "$PG_BIN/pg_ctl" -m fast -w stop >/dev/null || exit 1; fi
  rm -rf -- "$PGDATA" "$PGSOCK"
  if [[ -n "${scratch:-}" && "$scratch" == "$folder/$suite-home" ]]; then
    rm -rf -- "$scratch/local" "$scratch/studio"
  fi
}
trap cleanup_segment_fixture EXIT
"$PG_BIN/initdb" -D "$PGDATA" -U market --encoding=UTF8 --locale=C --auth-local=trust --auth-host=reject --no-sync >/dev/null
port=4785
"$PG_BIN/pg_ctl" -o "-p $port -h '' -k '$PGSOCK' -c max_connections=24" -l "$PGDATA/run.log" -w start >/dev/null
export REPLICATION_TEST_DATABASE_URL="postgres://market@127.0.0.1:$port/postgres?sslmode=disable&host=$(python3 -c 'import urllib.parse,os;print(urllib.parse.quote(os.environ["PGSOCK"],safe=""))')"
if [[ "$suite" == controls || "${MARKET_LOCALE_RETEST:-0}" == 1 ]]; then
  # Go's lifecycle evidence path is relative to MARKET_BUILD. Resolve only
  # fixture inputs from the existing build and keep every output in this run.
  scratch="$folder/$suite-home"
  mkdir -p "$scratch/studio" "$scratch/test-results/market/review" "$scratch/local/market"
  export MARKET_BUILD="$scratch/local/market"
  ln -sfn "$HERE" "$scratch/studio/market"
  for part in runtime bin; do ln -sfn "$MKT/../$part" "$scratch/local/$part"; done
  ln -sfn "$MKT/node_modules" "$MARKET_BUILD/node_modules"
  if [[ "${MARKET_LOCALE_RETEST:-0}" == 1 ]]; then
    ln -sfn "$folder/public" "$MARKET_BUILD/public"
  else
    ln -sfn "$MKT/public" "$MARKET_BUILD/public"
  fi
fi
cd "$MKT/runtime/cmd/cheapbuddy-market"
"$MKT/audit-test" -test.count=1 -test.timeout=20m -test.v -test.run "$match" | tee "$folder/$suite.log"
