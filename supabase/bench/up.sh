#!/usr/bin/env bash
# Starts a throwaway local Postgres with every migration loaded (no test data). Stop with: bash down.sh
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$HERE/../.."
BIN=/usr/lib/postgresql/16/bin; DIR=/tmp/hms-bench; SOCK=/tmp/hms-bench-sock; PORT=54330
bash "$HERE/down.sh" 2>/dev/null || true
rm -rf "$DIR" "$SOCK"; mkdir -p "$SOCK" "$DIR"
if [ "$(id -u)" = 0 ]; then chown postgres "$SOCK" "$DIR"; AS="su postgres -c"; else AS="bash -c"; fi
$AS "$BIN/initdb -D $DIR -A trust >/dev/null"
$AS "$BIN/pg_ctl -D $DIR -o '-p $PORT -k $SOCK -c listen_addresses= -c shared_buffers=128MB' -l $DIR/log -w start >/dev/null"
PSQL="psql -h $SOCK -p $PORT -U postgres -v ON_ERROR_STOP=1 -q"
$PSQL -d postgres -c "create database hms" >/dev/null
for f in "$ROOT/supabase/tests/00_supabase_stub.sql" "$ROOT"/supabase/migrations/*.sql; do $PSQL -d hms -f "$f" >/dev/null; done
echo "ready: psql -h $SOCK -p $PORT -U postgres -d hms"
