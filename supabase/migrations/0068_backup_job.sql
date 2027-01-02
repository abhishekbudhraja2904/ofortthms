-- The weekly copy of everything, kept outside Supabase. A scheduled job in the Cloudflare Worker asks for each table a page at a time
-- and stores the pages in Cloudflare R2. It proves who it is with a long token, made once: select backup_new_job_token();
-- Left out on purpose (they hold secrets, or are only noise): router keys, guest wifi codes and attempts, push keys and queues, TTLock account logins,
-- the job tokens themselves. Logins are included as id, email and phone only, never passwords.

create table backup_settings (id int primary key check (id = 1), token_hash text not null);
alter table backup_settings enable row level security;
revoke all on backup_settings from public, anon, authenticated;

create function backup_new_job_token() returns text language plpgsql security definer set search_path = public as $$
declare tok text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  insert into backup_settings (id, token_hash) values (1, encode(sha256(convert_to(tok, 'UTF8')), 'hex'))
  on conflict (id) do update set token_hash = excluded.token_hash;
  return tok;
end $$;
revoke all on function backup_new_job_token() from public, anon, authenticated;

create function backup_token_ok(p_token text) returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select token_hash = encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex') from backup_settings where id = 1), false)
$$;
revoke all on function backup_token_ok(text) from public, anon, authenticated;

-- The tables that go into the copy, in the order to restore them. auth_users is the list of logins (no passwords).
create function backup_table_list() returns text[] language sql stable set search_path = public as $$
  select array['auth_users'] || coalesce(array_agg(c.relname::text order by c.relname), '{}')
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public' and c.relkind = 'r'
     and c.relname not in ('backup_settings', 'channex_settings', 'push_settings', 'wifi_settings', 'wifi_vouchers', 'wifi_attempts',
                           'hotel_ttlock_accounts', 'push_queue', 'push_sent', 'push_devices')
$$;
revoke all on function backup_table_list() from public, anon, authenticated;

create function backup_tables(p_token text) returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if not backup_token_ok(p_token) then raise exception 'not allowed'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('name', t, 'rows', case when t = 'auth_users' then (select count(*) from auth.users)
           else coalesce((select reltuples::bigint from pg_class where oid = ('public.' || quote_ident(t))::regclass), 0) end)), '[]') from unnest(backup_table_list()) t);
end $$;

-- One page of one table as JSON rows. p_after is where the last page stopped (null for the first page). done = no more pages.
create function backup_chunk(p_token text, p_table text, p_after text default null, p_limit int default 1000) returns jsonb
language plpgsql security definer set search_path = public as $$
declare lim int := least(greatest(coalesce(p_limit, 1000), 1), 2000); rws jsonb; nxt text; n int;
begin
  if not backup_token_ok(p_token) then raise exception 'not allowed'; end if;
  if p_table is null or not (p_table = any(backup_table_list())) then raise exception 'unknown table'; end if;
  if p_table = 'auth_users' then
    select coalesce(jsonb_agg(j order by k), '[]'), max(k) into rws, nxt from (
      select jsonb_build_object('id', u.id, 'email', u.email, 'phone', to_jsonb(u)->'phone', 'created_at', to_jsonb(u)->'created_at') as j, u.id::text as k
        from auth.users u where p_after is null or u.id::text > p_after order by u.id::text limit lim) q;
  else
    execute format($f$select coalesce(jsonb_agg(j order by c), '[]'), (array_agg(c::text order by c desc))[1] from (
                        select to_jsonb(t) as j, t.ctid as c from public.%I t where ($1::text is null or t.ctid > $1::tid) order by t.ctid limit $2) q$f$, p_table)
      into rws, nxt using p_after, lim;
  end if;
  n := jsonb_array_length(rws);
  return jsonb_build_object('rows', rws, 'next', nxt, 'done', n < lim);
end $$;
revoke all on function backup_tables(text), backup_chunk(text, text, text, int) from public;
grant execute on function backup_tables(text), backup_chunk(text, text, text, int) to anon, authenticated;
