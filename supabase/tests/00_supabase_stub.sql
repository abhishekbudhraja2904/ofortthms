-- Stand-ins for what Supabase provides, for local testing only. Not a migration.
create schema auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text, encrypted_password text, updated_at timestamptz, raw_user_meta_data jsonb);
create schema extensions;
create extension pgcrypto schema extensions;
create function auth.uid() returns uuid language sql stable as
  $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create role authenticated nologin;
create role anon nologin;
grant usage on schema auth to authenticated;
grant execute on function auth.uid() to authenticated;
