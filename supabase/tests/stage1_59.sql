-- 0063 tests: guest wifi.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email) values ('00000000-0000-0000-0000-000000000591', 'owner59@x'), ('00000000-0000-0000-0000-000000000592', 'fd59@x'), ('00000000-0000-0000-0000-000000000593', 'hk59@x'), ('00000000-0000-0000-0000-000000000594', 'ob59@x');
\set u1 00000000-0000-0000-0000-000000000591
\set uf 00000000-0000-0000-0000-000000000592
\set uh 00000000-0000-0000-0000-000000000593
\set ub 00000000-0000-0000-0000-000000000594
select t.as_user(:'u1');
select create_hotel_from_setup($j$
{"hotel":{"name":"Wifi Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"WF",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"},{"number":"102","floor":1,"type":"Standard"},{"number":"103","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as hb \gset
select t.as_user(:'ub');
select create_hotel_from_setup($j$
{"hotel":{"name":"Other Wifi Hotel","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"OW",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as ho \gset
select t.as_admin();
insert into hotel_members (hotel_id, user_id, role, display_name) values (:'hb', :'uf', 'front_desk', 'Desk'), (:'hb', :'uh', 'housekeeping', 'Hk');

-- guests: 101 Rahul Sharma (staying), 102 Anita D'Souza Rao (staying, check-out was yesterday), 103 empty
insert into guests (hotel_id, name, phone) values (:'hb', 'Rahul Sharma', '9800000001') returning id as g1 \gset
insert into guests (hotel_id, name, phone) values (:'hb', 'Anita D''Souza Rao', '9800000002') returning id as g2 \gset
select id as rt from room_types where hotel_id = :'hb' \gset
select id as r101 from rooms where hotel_id = :'hb' and number = '101' \gset
select id as r102 from rooms where hotel_id = :'hb' and number = '102' \gset
insert into reservations (hotel_id, guest_id, room_type_id, room_id, status, check_in, check_out, adults, nightly_rate)
values (:'hb', :'g1', :'rt', :'r101', 'checked_in', current_date - 1, current_date + 2, 1, 3000) returning id as res1 \gset
insert into reservations (hotel_id, guest_id, room_type_id, room_id, status, check_in, check_out, adults, nightly_rate)
values (:'hb', :'g2', :'rt', :'r102', 'checked_in', current_date - 4, current_date - 1, 1, 3000);

-- off by default
set role anon;
select t.ok((wifi_check_portal('nope', '101', 'sharma') ->> 'reason') = 'off', 'unknown portal code is refused');

-- who may set it up: front desk cannot change settings or key; housekeeping sees nothing
select t.as_user(:'uf');
select t.fails($q$select wifi_settings_save('{"enabled":true}'::jsonb)$q$, 'not allowed', 'front desk cannot change wifi settings');
select t.fails($q$select wifi_new_key()$q$, 'not allowed', 'front desk cannot make a key');
select t.ok(jsonb_array_length(wifi_get() -> 'guests') = 2, 'front desk sees who is in house');
select t.as_user(:'uh');
select t.fails($q$select wifi_get()$q$, 'not allowed', 'housekeeping cannot open the wifi page');

-- owner sets it up
select t.as_user(:'u1');
select wifi_settings_save('{"enabled":true,"mode":"surname","max_devices":2,"grace_hours":2,"login_url":"https://gw.example/login","welcome":"Welcome!"}'::jsonb);
select wifi_new_key() as k1 \gset
select t.ok(:'k1' like 'wk_%' and length(:'k1') > 40, 'a key is made and shown once');
select t.ok(not (wifi_get()::text like '%' || :'k1' || '%'), 'the key is never readable again');
select t.ok((wifi_get() -> 'settings' ->> 'has_key')::boolean, 'settings say a key exists');
select wifi_get() -> 'settings' ->> 'portal_code' as pc \gset
select t.ok(length(:'pc') = 10, 'a public portal code exists');
select t.fails($q$select wifi_settings_save('{"mode":"banana"}'::jsonb)$q$, 'invalid mode', 'bad mode refused');
select t.fails($q$select wifi_settings_save('{"login_url":"ftp://x"}'::jsonb)$q$, 'must start with http', 'bad gateway address refused');

-- the gateway asks with the key
set role anon;
select t.ok((wifi_check_key(:'k1', '101', 'Sharma') ->> 'ok')::boolean, 'room + surname works');
select t.ok((wifi_check_key(:'k1', ' 101 ', ' SHARMA ') ->> 'ok')::boolean, 'case and spaces do not matter');
select t.ok((wifi_check_key(:'k1', '101', 'Rahul Sharma') ->> 'ok')::boolean, 'full name also works');
select t.ok((wifi_check_key(:'k1', '101', 'Sharma') ->> 'name') = 'Rahul' and (wifi_check_key(:'k1', '101', 'Sharma') ->> 'max_devices') = '2', 'answer has first name and the device limit');
select t.ok((wifi_check_key(:'k1', '102', 'Rao') ->> 'ok')::boolean = false, 'a guest past check-out time plus grace cannot log in') ;
select t.ok((wifi_check_key(:'k1', '103', 'Sharma') ->> 'ok')::boolean = false, 'an empty room cannot log in');
select t.ok((wifi_check_key(:'k1', '101', 'Verma') ->> 'reason') = 'no_match', 'wrong surname is refused with no hint');
select t.ok((wifi_check_key('wk_wrong', '101', 'Sharma') ->> 'reason') = 'bad_key', 'wrong key is refused');
select t.ok((wifi_check_portal(:'pc', '101', 'sharma', '1.2.3.4') ->> 'ok')::boolean, 'the public guest page works with its code');
select t.ok((wifi_portal_info(:'pc') ->> 'name') = 'Wifi Hotel' and (wifi_portal_info(:'pc') ->> 'login_url') = 'https://gw.example/login', 'portal page info');

select t.ok((wifi_check_portal(:'pc', '101', 'Rahul Sharma') ->> 'secret') = 'sharma', 'the answer carries the canonical secret even when the full name was typed');

-- cannot read tables or internals directly
select t.fails($q$select * from wifi_vouchers$q$, 'permission denied', 'tables are closed to the app');
select t.fails($q$select wifi_verify(gen_random_uuid(), '101', 'x', null)$q$, 'permission denied', 'the core check is not callable');

-- lockout: 8 wrong tries on a room
select wifi_check_key(:'k1', '101', 'wrong' || g) from generate_series(1, 8) g;
select t.ok((wifi_check_key(:'k1', '101', 'Sharma') ->> 'reason') = 'locked', 'after 8 wrong tries the room is locked, even for the right surname');
select t.ok((wifi_check_key(:'k1', '103', 'x') ->> 'reason') = 'no_match', 'other rooms are not affected');
-- the lockout ends after the window
select t.as_admin();
update wifi_attempts set at = now() - interval '20 minutes' where hotel_id = :'hb';
set role anon;
select t.ok((wifi_check_key(:'k1', '101', 'Sharma') ->> 'ok')::boolean, 'the room works again after 15 minutes');

-- a hammering device does not lock the real guest out (different device)
select t.as_admin();
delete from wifi_attempts where hotel_id = :'hb';
set role anon;
select wifi_check_portal(:'pc', '101', 'bad' || g, '7.7.7.7') from generate_series(1, 9) g;
select t.ok((wifi_check_portal(:'pc', '101', 'sharma', '7.7.7.7') ->> 'reason') = 'locked', 'the hammering device is locked');
select t.ok((wifi_check_portal(:'pc', '101', 'sharma', '6.6.6.6') ->> 'ok')::boolean, 'the guest on another device still gets in');

-- one device cannot sweep all rooms
select wifi_check_portal(:'pc', '10' || (g % 3 + 1), 'zz' || g, '9.9.9.9') from generate_series(1, 20) g;
select t.ok((wifi_check_portal(:'pc', '101', 'Sharma', '9.9.9.9') ->> 'reason') = 'locked', 'a device with 20 wrong tries is locked');
select t.ok((wifi_check_portal(:'pc', '101', 'Sharma', '8.8.8.8') ->> 'ok')::boolean, 'other devices are not locked by it');

-- code mode
select t.as_admin();
delete from wifi_attempts where hotel_id = :'hb';
select t.as_user(:'u1');
select wifi_settings_save('{"enabled":true,"mode":"code","max_devices":3,"grace_hours":2}'::jsonb);
select (wifi_get() -> 'guests' -> 0 ->> 'code') as code101 from (select 1) z \gset
select t.ok(length(:'code101') = 6, 'the front desk can read the stay code');
set role anon;
select t.ok((wifi_check_key(:'k1', '101', 'Sharma') ->> 'ok')::boolean = false, 'in code mode the surname no longer works');
select t.ok((wifi_check_key(:'k1', '101', lower(:'code101')) ->> 'ok')::boolean, 'the stay code works');

-- vouchers: front desk may make them; they expire and can be cancelled
select t.as_user(:'uf');
select wifi_voucher_add('Wedding hall', 6, 'wedding1', 'party2026') as vr \gset
select t.ok((:'vr'::jsonb ->> 'username') = 'wedding1', 'voucher made');
select (wifi_voucher_add('Visitor', 2) ->> 'username') as auto_user \gset
select t.ok(:'auto_user' ~ '^v[0-9]{5}$', 'a voucher with no user name gets one');
select t.fails($q$select wifi_voucher_add('Clash', 2, '101', 'abcdef')$q$, 'room number', 'a voucher cannot use a room number');
select t.fails($q$select wifi_voucher_add('Short', 2, 'abc', 'abc')$q$, 'at least 4', 'weak voucher secret refused');
set role anon;
select t.ok((wifi_check_key(:'k1', 'wedding1', 'party2026') ->> 'kind') = 'voucher', 'voucher logs in');
select t.ok((wifi_check_key(:'k1', 'wedding1', 'nope') ->> 'ok')::boolean = false, 'voucher with wrong secret refused');
select t.ok(jsonb_array_length(wifi_list_key(:'k1') -> 'accounts') = 3, 'list has 1 guest in code mode and 2 vouchers');
select t.as_user(:'uf');
select wifi_voucher_revoke((:'vr'::jsonb ->> 'id')::uuid);
set role anon;
select t.ok((wifi_check_key(:'k1', 'wedding1', 'party2026') ->> 'ok')::boolean = false, 'a cancelled voucher stops working');
select t.as_admin();
update wifi_vouchers set expires_at = now() - interval '1 minute' where hotel_id = :'hb' and username <> 'wedding1';
set role anon;
select t.ok(jsonb_array_length(wifi_list_key(:'k1') -> 'accounts') = 1, 'expired vouchers drop out of the list');

-- list in surname mode gives lower-case surname
select t.as_user(:'u1');
select wifi_settings_save('{"enabled":true,"mode":"surname"}'::jsonb);
set role anon;
select t.ok((wifi_list_key(:'k1') -> 'accounts' -> 0 ->> 'password') = 'sharma' and (wifi_list_key(:'k1') -> 'accounts' -> 0 ->> 'user') = '101', 'list gives room and lower-case surname');

-- a new key kills the old one
select t.as_user(:'u1');
select wifi_new_key() as k2 \gset
set role anon;
select t.ok((wifi_check_key(:'k1', '101', 'Sharma') ->> 'reason') = 'bad_key', 'the old key stops working');
select t.ok((wifi_check_key(:'k2', '101', 'Sharma') ->> 'ok')::boolean, 'the new key works');

-- another hotel cannot use this hotel's data: its key sees only its own rooms
select t.as_user(:'ub');
select wifi_settings_save('{"enabled":true}'::jsonb);
select wifi_new_key() as kb \gset
set role anon;
select t.ok((wifi_check_key(:'kb', '101', 'Sharma') ->> 'ok')::boolean = false, 'a key from another hotel does not see this hotel''s guests');

-- turning it off stops everything
select t.as_user(:'u1');
select wifi_settings_save('{"enabled":false}'::jsonb);
set role anon;
select t.ok((wifi_check_key(:'k2', '101', 'Sharma') ->> 'reason') = 'off', 'switched off means nobody logs in');
select t.as_admin();
