#!/usr/bin/env bash
# bash load.sh FIRST COUNT [ROOMS] [PER_ROOM]   e.g. bash load.sh 1 1   then   bash load.sh 2 9
HERE="$(cd "$(dirname "$0")" && pwd)"
psql -h /tmp/hms-bench-sock -p 54330 -U postgres -d hms -q -v first=$1 -v count=$2 -v rooms=${3:-100} -v per_room=${4:-200} -f "$HERE/seed.sql"
