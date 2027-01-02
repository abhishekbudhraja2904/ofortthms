#!/usr/bin/env bash
# Runs the migrations and tests against a throwaway local Postgres.
# Usage: bash supabase/tests/run.sh   (as root it uses the postgres OS user)
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"; ROOT="$HERE/../.."
BIN=/usr/lib/postgresql/16/bin; DIR=/tmp/hms-pg; SOCK=/tmp/hms-sock; PORT=54329
rm -rf "$DIR" "$SOCK"; mkdir -p "$SOCK"
if [ "$(id -u)" = 0 ]; then chown postgres "$SOCK"; AS="su postgres -c"; else AS="bash -c"; fi
mkdir -p "$DIR"; [ "$(id -u)" = 0 ] && chown postgres "$DIR"
$AS "$BIN/initdb -D $DIR -A trust >/dev/null"
$AS "$BIN/pg_ctl -D $DIR -o '-p $PORT -k $SOCK -c listen_addresses=' -l $DIR/log -w start >/dev/null"
trap '$AS "$BIN/pg_ctl -D $DIR -m immediate stop >/dev/null" || true' EXIT
PSQL="psql -h $SOCK -p $PORT -U postgres -v ON_ERROR_STOP=1 -q"
$PSQL -d postgres -c "create database hms" >/dev/null
for f in "$HERE/00_supabase_stub.sql" "$ROOT"/supabase/migrations/*.sql "$HERE/stage1_1.sql" "$HERE/stage1_2.sql" "$HERE/stage1_2b.sql" "$HERE/stage1_3.sql" "$HERE/stage1_4.sql" "$HERE/stage1_7.sql" "$HERE/stage1_8.sql" "$HERE/stage1_9.sql" "$HERE/stage1_10.sql" "$HERE/stage1_11.sql" "$HERE/stage1_12.sql" "$HERE/stage1_13.sql" "$HERE/stage1_14.sql" "$HERE/stage1_15.sql" "$HERE/stage1_16.sql" "$HERE/stage1_17.sql" "$HERE/stage1_18.sql" "$HERE/stage1_19.sql" "$HERE/stage1_20.sql" "$HERE/stage1_21.sql" "$HERE/stage1_22.sql" "$HERE/stage1_23.sql" "$HERE/stage1_26.sql" "$HERE/stage1_27.sql" "$HERE/stage1_28.sql" "$HERE/stage1_29.sql" "$HERE/stage1_30.sql" "$HERE/stage1_31.sql" "$HERE/stage1_32.sql" "$HERE/stage1_33.sql" "$HERE/stage1_34.sql" "$HERE/stage1_35.sql" "$HERE/stage1_36.sql" "$HERE/stage1_37.sql" "$HERE/stage1_38.sql" "$HERE/stage1_39.sql" "$HERE/stage1_40.sql" "$HERE/stage1_41.sql" "$HERE/stage1_42.sql" "$HERE/stage1_43.sql" "$HERE/stage1_44.sql" "$HERE/stage1_45.sql" "$HERE/stage1_46.sql" "$HERE/stage1_47.sql" "$HERE/stage1_48.sql" "$HERE/stage1_49.sql" "$HERE/stage1_50.sql" "$HERE/stage1_51.sql" "$HERE/stage1_52.sql" "$HERE/stage1_53.sql" "$HERE/stage1_54.sql" "$HERE/stage1_55.sql" "$HERE/stage1_56.sql" "$HERE/stage1_57.sql" "$HERE/stage1_58.sql" "$HERE/stage1_59.sql" "$HERE/stage1_60.sql" "$HERE/stage1_61.sql" "$HERE/stage1_62.sql" "$HERE/stage1_63.sql" "$HERE/stage1_64.sql"; do
  echo "== $(basename "$f")"; $PSQL -d hms -f "$f"
done
echo "ALL TESTS PASSED"
