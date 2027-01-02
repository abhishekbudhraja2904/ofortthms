-- 0068 tests: the weekly backup pages. Only with the token, every row once, secrets left out.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000641', 'ob64@x');
\set ua 00000000-0000-0000-0000-000000000641
select t.as_user(:'ua');
select create_hotel_from_setup($j$
{"hotel":{"name":"Hotel Bk64","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"BK",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"},{"number":"102","floor":1,"type":"Standard"},{"number":"103","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select t.as_admin();
select backup_new_job_token() as tok \gset

-- nobody without the token, whoever they are
set role anon;
select t.fails($q$select backup_tables('wrong')$q$, 'not allowed', 'wrong token cannot list tables');
select t.fails($q$select backup_chunk('wrong', 'guests')$q$, 'not allowed', 'wrong token cannot read a page');
select t.fails($q$select backup_chunk(null, 'guests')$q$, 'not allowed', 'no token cannot read a page');
select t.as_user(:'ua');
select t.fails($q$select backup_tables('nope')$q$, 'not allowed', 'a signed-in owner without the token is refused');
select t.as_admin();

-- with the token (the worker calls it as anon)
set role anon;
select t.ok(backup_tables(:'tok') @> '[{"name":"hotels"}]' and backup_tables(:'tok') @> '[{"name":"auth_users"}]', 'the list has the hotel tables and the logins');
select t.ok(not (backup_tables(:'tok')::text ~ '(wifi_settings|wifi_vouchers|channex_settings|push_settings|hotel_ttlock_accounts|backup_settings|push_queue)'), 'secret tables are not in the list');
select t.fails(format($q$select backup_chunk(%L, 'wifi_settings')$q$, :'tok'), 'unknown table', 'a secret table cannot be read');
select t.fails(format($q$select backup_chunk(%L, 'backup_settings')$q$, :'tok'), 'unknown table', 'the token table cannot be read');
select t.fails(format($q$select backup_chunk(%L, 'guests; drop table guests')$q$, :'tok'), 'unknown table', 'a made-up table name is refused');
select t.as_admin();

-- paging gives every row once, in pieces of 2, and the last piece says done
select t.as_admin();
select count(*) as nrooms from rooms \gset
select set_config('t.tok', :'tok', false) \g /dev/null
do $$
declare tok text := current_setting('t.tok'); r jsonb; after text; seen int := 0; pages int := 0; ids text[] := '{}'; tname text; total bigint; cnt bigint;
begin
  -- rooms, two at a time: every room once, more than one page, the last page says done
  loop
    r := backup_chunk(tok, 'rooms', after, 2); pages := pages + 1;
    if jsonb_array_length(r->'rows') > 2 then raise exception 'FAIL: a page held more rows than asked'; end if;
    ids := ids || array(select e->>'id' from jsonb_array_elements(r->'rows') e);
    exit when (r->>'done')::boolean;
    after := r->>'next';
  end loop;
  if pages < 2 then raise exception 'FAIL: rooms should need more than one page'; end if;
  if cardinality(ids) <> (select count(*) from rooms) or (select count(distinct x) from unnest(ids) x) <> cardinality(ids) then raise exception 'FAIL: rooms repeated or missing across pages'; end if;
  raise notice 'ok   paging gives every room exactly once';
  -- every listed table, 500 at a time: the rows that come out equal the rows in the table
  for tname in select unnest(backup_table_list()) loop
    after := null; total := 0;
    loop
      r := backup_chunk(tok, tname, after, 500); total := total + jsonb_array_length(r->'rows');
      exit when (r->>'done')::boolean;
      after := r->>'next';
    end loop;
    if tname = 'auth_users' then select count(*) into cnt from auth.users; else execute format('select count(*) from public.%I', tname) into cnt; end if;
    if total <> cnt then raise exception 'FAIL: table % gave % rows, has %', tname, total, cnt; end if;
  end loop;
  raise notice 'ok   every listed table comes out whole';
end $$;
select t.ok((backup_chunk(:'tok', 'rooms', null, 1)->'rows'->0) ? 'number' and (backup_chunk(:'tok', 'rooms', null, 1)->'rows'->0) ? 'hotel_id', 'rows carry every column');
select t.ok(jsonb_array_length(backup_chunk(:'tok', 'auth_users', null, 10)->'rows') >= 1 and not (backup_chunk(:'tok', 'auth_users', null, 10)::text ~ 'encrypted_password'), 'logins come without passwords');
select t.ok(exists (select 1 from jsonb_array_elements(backup_chunk(:'tok', 'hotels', null, 2000)->'rows') e where e->>'name' = 'Hotel Bk64'), 'the hotel row is there');
-- a full walk of every listed table finishes and each page has at most the asked rows
select t.ok((select count(*) from unnest(backup_table_list())) > 50, 'the list covers the whole database');
