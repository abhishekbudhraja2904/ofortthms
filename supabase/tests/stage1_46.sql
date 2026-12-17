-- 0048 tests: new hotels start as HLS; HMS details are filled in step by step by the owner.
\set QUIET 1
\set VERBOSITY terse
select t.as_admin();
insert into auth.users (id, email, raw_user_meta_data) values
  ('00000000-0000-0000-0000-000000000461', 'own46@x', '{"display_name":"Ravi"}'),
  ('00000000-0000-0000-0000-000000000462', 'pa46@x', '{}'),
  ('00000000-0000-0000-0000-000000000463', 'old46@x', '{}'),
  ('00000000-0000-0000-0000-000000000464', 'fd46@x', '{}');
\set own 00000000-0000-0000-0000-000000000461
\set pa 00000000-0000-0000-0000-000000000462
\set old 00000000-0000-0000-0000-000000000463
\set fd 00000000-0000-0000-0000-000000000464
insert into platform_admins values (:'pa') on conflict do nothing;

-- a hotel made by the old wizard is complete
select t.as_user(:'old');
select create_hotel_from_setup($j$
{"hotel":{"name":"Old Inn","checkin":"14:00","checkout":"12:00"},"invoice_prefix":"OI",
 "types":[{"name":"Standard","rate":3000}],"rooms":[{"number":"101","floor":1,"type":"Standard"}],
 "tax":{"thr":7500,"low":5,"high":18,"other":18}}
$j$::jsonb) as ho \gset
select t.as_admin();
select t.ok((select hms_steps from hotels where id = :'ho') = array['invoice','rates','tax']::text[] or (select hms_steps from hotels where id = :'ho') @> array['rates','tax','invoice']::text[], 'a hotel from the old wizard has every HMS step done');

-- a hotel the platform owner adds starts as HLS with nothing filled in
select t.as_user(:'pa');
select admin_create_hotel(:'own', '{"name":"New Inn"}'::jsonb) as hn \gset
select t.as_admin();
select t.ok(hotel_has(:'hn', 'hls'), 'a new hotel starts with the HLS tick');
select t.ok(not hotel_has(:'hn', 'phone_keys') and not hotel_has(:'hn', 'restaurant'), 'and no other feature');
select t.ok((select hms_steps from hotels where id = :'hn') = '{}', 'no HMS step is done yet');
select t.ok((select state from (select subscription_info(:'hn') ->> 'state' as state) q) = 'ok', 'the new hotel is not read-only');

-- first login, then the HMS steps
select t.as_user(:'own');
select complete_hotel_setup($j$
{"types":[{"name":"Standard","rate":2500}],"rooms":[{"number":"101","floor":1,"type":"Standard"}],"invoice_prefix":"INV"}
$j$::jsonb);
select id as rt from room_types where hotel_id = :'hn' limit 1 \gset
select t.fails($$select hms_details_save('bogus', '{}'::jsonb)$$, 'unknown step', 'only known steps');
select t.fails(format($q$select hms_details_save('rates', '{"types":[{"id":"%s","rate":0}]}'::jsonb)$q$, :'rt'), 'above zero', 'a price must be above zero');
select t.fails($q$select hms_details_save('rates', '{"types":[{"id":"00000000-0000-0000-0000-0000000000aa","rate":900}]}'::jsonb)$q$, 'unknown room type', 'only its own room types');
select hms_details_save('rates', format('{"types":[{"id":"%s","rate":4200}]}', :'rt')::jsonb);
select t.ok((select base_rate from room_types where id = :'rt') = 4200, 'the room price is saved');
select t.fails($$select hms_details_save('tax', '{"thr":7500,"low":-5,"high":18,"other":18}'::jsonb)$$, 'zero or more', 'a negative tax is refused');
select hms_details_save('tax', '{"thr":7500,"low":5,"high":18,"other":18}'::jsonb);
select t.fails($$select hms_details_save('invoice', '{"gstin":"bad"}'::jsonb)$$, 'GSTIN', 'a bad GSTIN is refused');
select hms_details_save('invoice', '{"gstin":"07abcde1234f1z5","address":"12 Mall Road","phone":"9800000001","city":"Solan","invoice_prefix":"NI"}'::jsonb) as steps \gset
select t.as_admin();
select t.ok((select hms_steps from hotels where id = :'hn') @> array['rates','tax','invoice']::text[], 'all three steps are recorded');
select t.ok((select gstin from hotels where id = :'hn') = '07ABCDE1234F1Z5' and (select address from hotels where id = :'hn') = '12 Mall Road' and (select invoice_prefix from hotels where id = :'hn') = 'NI', 'invoice details saved');
select t.ok((select (tax_rules->'room_slab'->>'rate_up_to')::numeric from hotels where id = :'hn') = 5, 'GST rates saved');

-- someone who is not an owner cannot fill them in
select t.as_user(:'pa');
select t.fails($$select hms_details_save('tax', '{"thr":7500,"low":5,"high":18,"other":18}'::jsonb)$$, 'owner only', 'only a hotel owner can save HMS details');
