#!/usr/bin/env bash
# bash ex.sh "select ..."   -> shows the plan as hotel 1's owner
U=$(psql -h /tmp/hms-bench-sock -p 54330 -U postgres -d hms -At -q -c "select md5('u1')::uuid")
{ echo "set role authenticated; select set_config('request.jwt.claim.sub','$U',false) \\g /dev/null"; echo "explain (analyze, buffers off, costs off, timing off) $1;"; } | psql -h /tmp/hms-bench-sock -p 54330 -U postgres -d hms -q
