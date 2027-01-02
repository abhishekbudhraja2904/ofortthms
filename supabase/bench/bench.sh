#!/usr/bin/env bash
# bash bench.sh [HOTEL_NUMBER=1]  -> times each screen query as that hotel's owner (permission rules on), best of 5.
HERE="$(cd "$(dirname "$0")" && pwd)"; N=${1:-1}
PS="psql -h /tmp/hms-bench-sock -p 54330 -U postgres -d hms -At -q"
U=$($PS -c "select md5('u$N')::uuid")
hotels=$($PS -c "select count(*) from hotels"); res=$($PS -c "select count(*) from reservations")
echo "## $hotels hotels, $res bookings in the database; timings are for hotel $N (best of 5, ms)"
while IFS='|' read -r name sql; do
  [ -z "$name" ] && continue
  best=999999
  for i in 1 2 3 4 5; do
    t=$( { echo "set role authenticated; select set_config('request.jwt.claim.sub','$U',false); \\timing on"; echo "$sql;"; } | psql -h /tmp/hms-bench-sock -p 54330 -U postgres -d hms -q -o /dev/null 2>&1 | sed -n 's/^Time: \([0-9.]*\) ms.*/\1/p' | tail -1)
    [ -n "$t" ] && best=$(echo "$t $best" | awk '{print ($1<$2)?$1:$2}')
  done
  printf "%-40s %10s\n" "$name" "$best"
done < "$HERE/queries.txt"
