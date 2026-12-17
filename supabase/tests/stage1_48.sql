-- 0052 tests: the look-and-feel switches.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000481', 'fx-pa@x', '{}'),
  ('00000000-0000-0000-0000-000000000482', 'fx-user@x', '{}');
\set pa 00000000-0000-0000-0000-000000000481
\set usr 00000000-0000-0000-0000-000000000482
insert into platform_admins values (:'pa') on conflict do nothing;

select t.as_user(:'usr');
select t.ok(ui_effects() = '{}'::jsonb, 'with nothing saved every effect is on (an empty list)');
select t.fails($$select admin_set_ui_effect('magnetic', false)$$, 'not allowed', 'a normal user cannot switch an effect');
select t.fails($$select * from platform_settings$$, 'permission denied', 'nobody reads the table directly');

select t.as_user(:'pa');
select t.ok(admin_set_ui_effect('magnetic', false) = '{"magnetic": false}'::jsonb, 'the platform owner switches one off');
select t.ok(admin_set_ui_effect('velocity_tilt', false) = '{"magnetic": false, "velocity_tilt": false}'::jsonb, 'a second switch keeps the first');
select t.ok(admin_set_ui_effect('magnetic', true) = '{"magnetic": true, "velocity_tilt": false}'::jsonb, 'a switch can be turned back on');
select t.fails($$select admin_set_ui_effect('flying_cars', true)$$, 'unknown effect', 'only the known effects');
select t.fails($$select admin_set_ui_effect('magnetic', null)$$, 'on or off', 'on or off is required');

select t.as_user(:'usr');
select t.ok((ui_effects() ->> 'velocity_tilt') = 'false', 'every signed-in user sees the saved setting');
select t.as_admin();
\echo 48 ok
