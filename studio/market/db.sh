#!/usr/bin/env bash
set -euo pipefail
source "$(dirname "$0")/env.sh"
umask 077
mkdir -p "$PGSOCK"
if [[ ${1:-start} = stop ]]; then
  "$PG_BIN/pg_ctl" -m fast stop
  exit
fi
if [[ ! -f "$PGDATA/PG_VERSION" ]]; then
  "$PG_BIN/initdb" -D "$PGDATA" -U market --encoding=UTF8 --locale=C --auth-local=trust --auth-host=reject --no-sync >"$MKT/pg-init.log"
fi
# No TCP listener. The only socket lives inside this user's mode-0700 directory.
if ! "$PG_BIN/pg_ctl" status >/dev/null; then
  "$PG_BIN/pg_ctl" -o "-p 4727 -h '' -k '$PGSOCK' -c max_connections=24" -l "$MKT/pg.log" -w start
fi
