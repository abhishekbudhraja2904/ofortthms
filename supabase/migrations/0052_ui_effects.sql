-- 0052: look-and-feel effects the platform owner can switch on or off for every hotel.
-- One row in platform_settings ("ui_effects") holds {effect: true|false}. An effect with no entry is on.
create table if not exists platform_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
alter table platform_settings enable row level security;
-- No policies on purpose: nobody reads or writes the table directly. The two functions below are the only way in.
revoke all on platform_settings from public, anon, authenticated;

create or replace function ui_effects() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((select value from platform_settings where key = 'ui_effects'), '{}'::jsonb);
$$;

create or replace function admin_set_ui_effect(p_key text, p_on boolean) returns jsonb
language plpgsql security definer set search_path = public as $$
declare cur jsonb; nxt jsonb;
begin
  if not is_platform_admin() then raise exception 'not allowed: platform owner only'; end if;
  if p_key is null or p_key not in ('toggle_squash','hold_confirm','magnetic','pill_glide','skeleton','button_progress','origin_menu','search_expand','velocity_tilt') then
    raise exception 'unknown effect';
  end if;
  if p_on is null then raise exception 'say on or off'; end if;
  cur := ui_effects();
  nxt := cur || jsonb_build_object(p_key, p_on);
  insert into platform_settings (key, value) values ('ui_effects', nxt)
  on conflict (key) do update set value = excluded.value, updated_at = now();
  return nxt;
end $$;

revoke all on function ui_effects(), admin_set_ui_effect(text, boolean) from public, anon;
grant execute on function ui_effects() to authenticated;
grant execute on function admin_set_ui_effect(text, boolean) to authenticated;
