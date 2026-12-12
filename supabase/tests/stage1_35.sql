-- 0036 tests: the Service tab record. Staff can save their own data; nobody but the platform owner can switch the AMC on.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000351', 'owner35@x'), ('00000000-0000-0000-0000-000000000352', 'pa35@x'), ('00000000-0000-0000-0000-000000000353', 'other35@x');
\set u1 00000000-0000-0000-0000-000000000351
\set pa 00000000-0000-0000-0000-000000000352
\set u2 00000000-0000-0000-0000-000000000353
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Service Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"SV",
 "types":[{"name":"Deluxe","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Deluxe"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hs \gset
select t.as_user(:'u2');
select create_hotel_from_setup($j$
{"hotel":{"name":"Other Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"OT",
 "types":[{"name":"Deluxe","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Deluxe"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as ho \gset
select t.as_admin();
insert into platform_admins values (:'pa') on conflict do nothing;

-- the owner saves a record
select t.as_user(:'u1');
insert into service_state (hotel_id, data) values (:'hs', '{"installed_on":"2026-01-10"}'::jsonb);
update service_state set data = '{"installed_on":"2026-01-10","cards":{"qty":40,"low_at":50}}'::jsonb where hotel_id = :'hs';
do $$ begin if (select data->'cards'->>'qty' from service_state) <> '40' then raise exception 'save did not stick'; end if; end $$;
-- the owner cannot switch the AMC on, by update or by insert
do $$ begin
  begin update service_state set amc_live = true; raise exception 'owner switched AMC on'; exception when insufficient_privilege then null; end;
  begin update service_state set amc_until = '2030-01-01'; raise exception 'owner set AMC date'; exception when insufficient_privilege then null; end;
end $$;
-- another hotel cannot see or change it
select t.as_user(:'u2');
do $$ begin
  if (select count(*) from service_state) <> 0 then raise exception 'saw another hotel''s record'; end if;
  begin perform service_set_amc((select id from hotels where name = 'Service Hotel'), true, '2030-01-01'); raise exception 'non platform owner switched AMC'; exception when insufficient_privilege then null; end;
end $$;
-- the platform owner switches it on; the hotel reads it
select t.as_user(:'pa');
select service_set_amc(:'hs', true, '2027-02-10');
select t.as_user(:'u1');
do $$ begin
  if not (select amc_live from service_state) or (select amc_until from service_state) <> '2027-02-10' then raise exception 'AMC not readable'; end if;
  if (select data->'cards'->>'qty' from service_state) <> '40' then raise exception 'AMC switch wiped the hotel data'; end if;
end $$;
-- anon sees nothing
set role anon;
do $$ begin begin perform count(*) from service_state; raise exception 'anon read service_state'; exception when insufficient_privilege then null; end; end $$;
