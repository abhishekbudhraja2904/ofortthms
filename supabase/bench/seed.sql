-- Adds fake busy hotels to the local benchmark database.
-- psql vars: first (first hotel number), count (how many hotels), rooms (per hotel), per_room (bookings per room)
-- Each hotel gets: an owner, 5 room types, rooms, guests, bookings (past, in-house today, future, some cancelled),
-- stays, bills, charges, payments and invoices. Ids are derived from numbers so reruns never clash.
\set ON_ERROR_STOP on
\timing off
set session_replication_role = replica;   -- skip audit/side-effect triggers while bulk loading; the data is written consistent
set work_mem = '256MB'; set maintenance_work_mem = '512MB';

create temp table hs as select i as n, md5('h'||i)::uuid as id from generate_series(:first, :first + :count - 1) i;

insert into auth.users (id, email) select md5('u'||n)::uuid, 'owner'||n||'@bench.test' from hs;
insert into hotels (id, name, city, setup_done) select id, 'Bench Hotel '||n, 'Delhi', true from hs;
insert into hotel_members (hotel_id, user_id, display_name, role) select id, md5('u'||n)::uuid, 'Owner '||n, 'owner' from hs;

insert into room_types (id, hotel_id, name, base_rate, sort)
select md5('t'||h.n||'-'||j)::uuid, h.id, 'Type '||j, 2500 + j*1800, j from hs h, generate_series(0,4) j;

insert into rooms (id, hotel_id, room_type_id, number, floor)
select md5('r'||h.n||'-'||k)::uuid, h.id, md5('t'||h.n||'-'||(k%5))::uuid, (100+k)::text, k/20 from hs h, generate_series(0, :rooms - 1) k;

-- guests: about 0.6 per booking slot, so many guests come back
create temp table gcount as select (:rooms * :per_room * 6 / 10) as g;
insert into guests (id, hotel_id, name, phone, created_at)
select md5('g'||h.n||'-'||x)::uuid, h.id,
       (array['Rahul','Priya','Amit','Neha','Vikram','Anjali','Suresh','Pooja','Karan','Meera','Sanjay','Divya','Rohit','Kavita','Arjun','Isha'])[1 + x % 16] || ' ' ||
       (array['Sharma','Verma','Gupta','Singh','Kumar','Mehta','Jain','Agarwal','Malhotra','Kapoor','Bansal','Chopra'])[1 + (x / 16) % 12] || ' ' || x,
       '9' || lpad(((h.n * 7919 + x * 104729) % 1000000000)::text, 9, '0'), now() - (x % 900) * interval '1 day'
from hs h, gcount, generate_series(0, (select g from gcount) - 1) x;

-- bookings: each room gets a chain of 1-3 night stays, 4 days apart so none overlap; last tenth are in the future
create temp table rz as
select h.n as hn, h.id as hid, k as room_k, b as seq,
       md5('b'||h.n||'-'||k||'-'||b)::uuid as rid,
       md5('r'||h.n||'-'||k)::uuid as room_id,
       md5('t'||h.n||'-'||(k%5))::uuid as tid,
       md5('g'||h.n||'-'||((k*31 + b*17) % (select g from gcount)))::uuid as gid,
       (current_date - 4*(:per_room - :per_room/10) + 4*b - (k%4))::date as ci,
       (current_date - 4*(:per_room - :per_room/10) + 4*b - (k%4) + 1 + ((b+k)%3))::date as co,
       2500 + (k%5)*1800 as rate,
       (b % 20 = 7) as cancelled
from hs h, generate_series(0, :rooms - 1) k, generate_series(0, :per_room - 1) b;

insert into reservations (id, hotel_id, guest_id, room_type_id, room_id, status, source, check_in, check_out, adults, nightly_rate, created_at)
select rid, hid, gid, tid, case when cancelled then null else room_id end,
       case when cancelled then 'cancelled' when co <= current_date then 'checked_out' when ci <= current_date then 'checked_in' else 'booked' end,
       (array['walk_in','phone','online','website','booking_com','makemytrip'])[1 + (room_k + seq) % 6],
       ci, co, 2, rate, ci - interval '9 days'
from rz;

create temp table sz as select * from rz where not cancelled and ci <= current_date;
insert into stays (id, hotel_id, reservation_id, room_id, status, checked_in_at, expected_out_at, checked_out_at)
select md5('s'||rid)::uuid, hid, rid, room_id, case when co <= current_date then 'checked_out' else 'in_house' end,
       ci + interval '14 hours', co + interval '12 hours', case when co <= current_date then co + interval '11 hours' end
from sz;

insert into folios (id, hotel_id, stay_id, status, kind, created_at)
select md5('f'||rid)::uuid, hid, md5('s'||rid)::uuid, case when co <= current_date then 'closed' else 'open' end, 'stay', ci + interval '14 hours' from sz;

-- room tariff on finished stays (open stays post theirs the first time someone looks, as in real life), plus food and laundry on some
insert into folio_charges (hotel_id, folio_id, category, description, amount, gst_rate, charge_date, created_at)
select hid, md5('f'||rid)::uuid, 'room', 'Room tariff × '||(co-ci)||' nights', rate*(co-ci), case when rate <= 7500 then 5 else 18 end, ci, ci + interval '14 hours'
from sz where co <= current_date;
insert into folio_charges (hotel_id, folio_id, category, description, amount, gst_rate, charge_date, created_at)
select hid, md5('f'||rid)::uuid, 'food', 'Dinner', 400 + (seq%7)*150, 18, ci, ci + interval '20 hours' from sz where seq % 2 = 0;
insert into folio_charges (hotel_id, folio_id, category, description, amount, gst_rate, charge_date, created_at)
select hid, md5('f'||rid)::uuid, 'laundry', 'Laundry', 250, 5, ci, ci + interval '18 hours' from sz where seq % 5 = 0;

-- payments: finished stays paid in full (cash, UPI, card), in-house stays hold an advance
insert into payments (hotel_id, folio_id, kind, mode, amount, received_at)
select c.hotel_id, c.folio_id, 'payment', (array['cash','upi','card'])[1 + (abs(hashtext(c.folio_id::text)) % 3)],
       sum(c.amount + round(c.amount*c.gst_rate/100, 2)), z.co + interval '11 hours'
from folio_charges c join sz z on md5('f'||z.rid)::uuid = c.folio_id where z.co <= current_date group by c.hotel_id, c.folio_id, z.co;
insert into payments (hotel_id, folio_id, kind, mode, amount, received_at)
select hid, md5('f'||rid)::uuid, 'payment', 'upi', 1000, ci + interval '15 hours' from sz where co > current_date;

-- invoices for finished stays
insert into invoices (hotel_id, folio_id, series, fy, number, invoice_no, issued_at, customer_name, lines, taxable, cgst, sgst, igst, total)
select hid, md5('f'||rid)::uuid, 'A', '2026-27', row_number() over (partition by hid order by ci, rid)::int + (select coalesce(max(number),0) from invoices i2 where i2.hotel_id = sz.hid),
       'A/'||(row_number() over (partition by hid order by ci, rid)), co + interval '11 hours', 'Guest', '[]'::jsonb,
       t.taxable, round(t.tax/2, 2), round(t.tax/2, 2), 0, t.taxable + t.tax
from sz join lateral (select sum(amount) taxable, sum(round(amount*gst_rate/100,2)) tax from folio_charges where folio_id = md5('f'||sz.rid)::uuid) t on true
where co <= current_date;

-- a few housekeeping jobs and some room dirt, as on any day
insert into housekeeping_tasks (hotel_id, room_id, status, created_at)
select hid, room_id, 'todo', now() from rz where seq = :per_room - :per_room/10 and room_k % 6 = 0 and not cancelled;

drop table rz, sz, gcount, hs;
reset session_replication_role;
analyze;
