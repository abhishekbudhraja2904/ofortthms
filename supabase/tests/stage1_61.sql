-- 0065 tests: merged permission rules keep exactly the same access, and no table has two overlapping rules left.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000611', 'own61@x'), ('00000000-0000-0000-0000-000000000612', 'fd61@x'), ('00000000-0000-0000-0000-000000000613', 'hk61@x'), ('00000000-0000-0000-0000-000000000614', 'pa61@x'), ('00000000-0000-0000-0000-000000000615', 'mg61@x');
\set u1 00000000-0000-0000-0000-000000000611
\set uf 00000000-0000-0000-0000-000000000612
\set uh 00000000-0000-0000-0000-000000000613
\set pa 00000000-0000-0000-0000-000000000614
\set um 00000000-0000-0000-0000-000000000615
insert into platform_admins values (:'pa');
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Eff Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"EF",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select t.as_admin();
insert into hotel_members (hotel_id, user_id, role, display_name) values (:'hb', :'uf', 'front_desk', 'Desk'), (:'hb', :'uh', 'housekeeping', 'Hk'), (:'hb', :'um', 'manager', 'Mgr');
select id as r1 from rooms where hotel_id = :'hb' \gset
select t.as_user(:'pa');
select admin_set_features(:'hb', 'Plus', '{banquet}');
select t.as_admin();
insert into halls (hotel_id, name, capacity) values (:'hb', 'Grand', 100);

-- owner writes and reads a hall
select t.as_user(:'u1');
update halls set name = 'Grand Hall' where hotel_id = :'hb';
do $$ begin if (select count(*) from halls) <> 1 then raise exception 'owner cannot read halls'; end if; end $$;
-- manager can write, housekeeping can read but not write, front desk can read
select t.as_user(:'um');
update halls set name = 'Grand 2' where hotel_id = :'hb';
do $$ begin if (select name from halls) <> 'Grand 2' then raise exception 'manager could not update hall'; end if; end $$;
select t.as_user(:'uh');
do $$ begin
  if (select count(*) from halls) <> 1 then raise exception 'housekeeping cannot read halls'; end if;
  update halls set name = 'Hacked';
  if (select count(*) from halls where name = 'Hacked') <> 0 then raise exception 'housekeeping changed a hall'; end if;
  begin insert into halls (hotel_id, name, capacity) values ((select hotel_id from halls limit 1), 'X', 1); raise exception 'housekeeping inserted a hall';
  exception when insufficient_privilege or check_violation then null; end;
end $$;
-- front desk can still update a room, housekeeping still cannot
select t.as_user(:'uf');
update rooms set out_of_order = true where id = :'r1';
do $$ begin if (select out_of_order from rooms) is not true then raise exception 'front desk could not update room'; end if; end $$;
select t.as_user(:'uh');
update rooms set out_of_order = false where id = :'r1';
do $$ begin if (select out_of_order from rooms) is not true then raise exception 'housekeeping changed a room'; end if; end $$;
-- licences: the owner reads their own, the platform admin reads all, the front desk reads none
select t.as_user(:'uf');
do $$ begin if (select count(*) from licences) <> 0 then raise exception 'front desk can read licences'; end if; end $$;
select t.as_user(:'pa');
do $$ begin if (select count(*) from licences) < 1 then raise exception 'platform admin cannot read licences'; end if; end $$;
-- hotel members: owner manages, front desk only reads
select t.as_user(:'uf');
do $$ begin
  if (select count(*) from hotel_members) < 1 then raise exception 'front desk cannot read members'; end if;
  update hotel_members set role = 'owner';
  if (select count(*) from hotel_members where role = 'owner' and user_id <> '00000000-0000-0000-0000-000000000611'::uuid) <> 0 then raise exception 'front desk changed a member'; end if;
end $$;

-- structure: no table is left with two permissive rules for the same action
select t.as_admin();
do $$ declare bad text; begin
  select string_agg(tablename || ':' || cmd, ', ') into bad from (
    select tablename, a.cmd from pg_policies p, lateral (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE')) a(cmd)
    where schemaname = 'public' and permissive = 'PERMISSIVE' and (p.cmd = a.cmd or p.cmd = 'ALL')
    group by tablename, a.cmd having count(*) > 1) x;
  if bad is not null then raise exception 'overlapping rules left: %', bad; end if;
  -- every foreign key now has an index
  select string_agg(c.conname, ', ') into bad from pg_constraint c where c.contype = 'f' and c.connamespace = 'public'::regnamespace
    and not exists (select 1 from pg_index i where i.indrelid = c.conrelid and (i.indkey::int2[])[0:array_length(c.conkey, 1) - 1] = c.conkey);
  if bad is not null then raise exception 'foreign keys without an index: %', bad; end if;
  if not exists (select 1 from pg_constraint where conrelid = 'public.card_group_access'::regclass and contype = 'p') then raise exception 'no primary key'; end if;
end $$;
\echo stage1_61 ok
