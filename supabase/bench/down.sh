#!/usr/bin/env bash
BIN=/usr/lib/postgresql/16/bin; DIR=/tmp/hms-bench
if [ "$(id -u)" = 0 ]; then su postgres -c "$BIN/pg_ctl -D $DIR -m immediate stop >/dev/null" 2>/dev/null; else $BIN/pg_ctl -D $DIR -m immediate stop >/dev/null 2>&1; fi
true
