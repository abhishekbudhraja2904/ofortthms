-- 0064 tests: stay_balances gives the same balances as opening each bill, posts the room tariff once, and respects hotels.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000601', 'owner60@x'), ('00000000-0000-0000-0000-000000000602', 'other60@x');
\set u1 00000000-0000-0000-0000-000000000601
\set ub 00000000-0000-0000-0000-000000000602
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Bal Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"BA",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"},{"number":"102","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select t.as_user(:'ub');
select create_hotel_from_setup($j$
{"hotel":{"name":"Other Bal Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"OB",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as ho \gset
select id as o_std from room_types where hotel_id = :'ho' \gset
select id as o_r1 from rooms where hotel_id = :'ho' \gset
select create_reservation(jsonb_build_object('room_type_id', :'o_std', 'room_id', :'o_r1', 'guest', jsonb_build_object('name','Other Guest','phone','9000000009'),
  'check_in', current_date, 'check_out', current_date + 1, 'nightly_rate', 3000)) as orv \gset
select check_in(jsonb_build_object('reservation_id', :'orv')) as ost \gset
select t.as_user(:'u1');
select id as std from room_types where hotel_id = :'hb' \gset
select id as r1 from rooms where hotel_id = :'hb' and number = '101' \gset
select id as r2 from rooms where hotel_id = :'hb' and number = '102' \gset
select create_reservation(jsonb_build_object('room_type_id', :'std', 'room_id', :'r1', 'guest', jsonb_build_object('name','Guest One','phone','9000000001'),
  'check_in', current_date, 'check_out', current_date + 2, 'nightly_rate', 3000)) as rv1 \gset
select check_in(jsonb_build_object('reservation_id', :'rv1')) as st1 \gset
select create_reservation(jsonb_build_object('room_type_id', :'std', 'room_id', :'r2', 'guest', jsonb_build_object('name','Guest Two','phone','9000000002'),
  'check_in', current_date, 'check_out', current_date + 1, 'nightly_rate', 3000)) as rv2 \gset
select check_in(jsonb_build_object('reservation_id', :'rv2')) as st2 \gset
select id as fo2 from folios where stay_id = :'st2' \gset
select record_payment(jsonb_build_object('folio_id', :'fo2', 'mode', 'cash', 'amount', 1000));

select set_config('t.st1', :'st1', false), set_config('t.st2', :'st2', false), set_config('t.ost', :'ost', false);
do $$
declare a numeric; b numeric; n int; rows int;
begin
  -- room tariff is not posted yet: 2 nights @3000 + 5% = 6300 for guest one
  select r_balance into a from stay_balances(array[current_setting('t.st1')::uuid, current_setting('t.st2')::uuid]) where r_stay = current_setting('t.st1')::uuid;
  if a <> 6300 then raise exception 'guest one should owe 6300, got %', a; end if;
  select r_balance into b from stay_balances(array[current_setting('t.st1')::uuid, current_setting('t.st2')::uuid]) where r_stay = current_setting('t.st2')::uuid;
  if b <> 3150 - 1000 then raise exception 'guest two should owe 2150, got %', b; end if;
  -- asking again does not post the room twice
  perform stay_balances(array[current_setting('t.st1')::uuid, current_setting('t.st2')::uuid]);
  select count(*) into n from folio_charges where category = 'room' and voided_at is null and folio_id in (select id from folios where stay_id in (current_setting('t.st1')::uuid, current_setting('t.st2')::uuid));
  if n <> 2 then raise exception 'room tariff should be posted once per stay, got %', n; end if;
  -- same numbers as the bill screen reads
  select count(*) into n from folio_summary where stay_id = current_setting('t.st1')::uuid and balance = 6300;
  if n <> 1 then raise exception 'folio summary disagrees'; end if;
  -- empty and null lists are fine
  select count(*) into rows from stay_balances(array[]::uuid[]); if rows <> 0 then raise exception 'empty list should give nothing'; end if;
  select count(*) into rows from stay_balances(null); if rows <> 0 then raise exception 'null list should give nothing'; end if;
  -- another hotel's guest is invisible
  select count(*) into rows from stay_balances(array[current_setting('t.ost')::uuid]); if rows <> 0 then raise exception 'other hotel stay leaked'; end if;
end $$;
-- the other hotel's bill was not touched
select t.as_admin();
do $$ declare n int; begin
  select count(*) into n from folio_charges where category = 'room' and folio_id in (select id from folios where stay_id = current_setting('t.ost')::uuid);
  if n <> 0 then raise exception 'other hotel bill was changed'; end if;
end $$;
-- not callable without signing in
set role anon;
do $$ begin
  begin perform stay_balances(array[gen_random_uuid()]); raise exception 'anon could call stay_balances';
  exception when insufficient_privilege then null; end;
end $$;
\echo stage1_60 ok
