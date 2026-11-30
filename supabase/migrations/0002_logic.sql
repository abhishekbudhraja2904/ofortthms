-- OFORTT HMS · Stage 1.1 · functions, triggers, room board view
-- Needs auth.uid() (Supabase provides it).

-- ───────── small helpers ─────────
create function app_role(h uuid) returns text
language sql stable security definer set search_path = public as $$
  select role from hotel_members where hotel_id = h and user_id = auth.uid()
$$;

create function is_platform_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from platform_admins where user_id = auth.uid())
$$;

create function india_fy(d date) returns text
language sql immutable as $$
  select case when extract(month from d) >= 4
    then extract(year from d)::int || '-' || lpad(((extract(year from d)::int + 1) % 100)::text, 2, '0')
    else (extract(year from d)::int - 1) || '-' || lpad((extract(year from d)::int % 100)::text, 2, '0') end
$$;

-- GST rate for a room charge, from the hotel's own tax_rules (a setting, not hard-coded law).
create function room_gst_rate(h uuid, nightly numeric) returns numeric
language sql stable set search_path = public as $$
  select case when nightly <= (tax_rules->'room_slab'->>'threshold_per_night')::numeric
              then (tax_rules->'room_slab'->>'rate_up_to')::numeric
              else (tax_rules->'room_slab'->>'rate_above')::numeric end
  from hotels where id = h
$$;

-- ───────── audit trail (append-only) ─────────
create function audit_row() returns trigger
language plpgsql security definer set search_path = public as $$
declare n jsonb := to_jsonb(new); o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) end;
begin
  insert into audit_log (hotel_id, actor, action, entity, entity_id, details)
  values ((n->>'hotel_id')::uuid, auth.uid(), lower(tg_op), tg_table_name, (n->>'id')::uuid,
          case when o is null then jsonb_build_object('new', n)
               else jsonb_build_object('old', o, 'new', n) end);
  return null;
end $$;

create function forbid_change() returns trigger language plpgsql as $$
begin raise exception '% is append-only', tg_table_name; end $$;

create trigger audit_log_no_update before update or delete on audit_log
  for each row execute function forbid_change();
create trigger audit_log_no_truncate before truncate on audit_log
  for each statement execute function forbid_change();

do $$
declare t text;
begin
  foreach t in array array['key_cards','payments','folio_charges','invoices','stays','reservations','rooms','hotel_members'] loop
    execute format('create trigger %I after insert or update on %I for each row execute function audit_row()', t || '_audit', t);
  end loop;
end $$;

-- ───────── stays: check-in opens a bill, check-out needs it settled ─────────
create function stay_before_insert() returns trigger
language plpgsql set search_path = public as $$
declare r reservations; rm rooms;
begin
  select * into r  from reservations where id = new.reservation_id;
  select * into rm from rooms where id = new.room_id;
  if r.status <> 'booked' then raise exception 'reservation is %, not booked', r.status; end if;
  if rm.out_of_order then raise exception 'room % is out of order', rm.number; end if;
  return new;
end $$;
create trigger stays_before_insert before insert on stays for each row execute function stay_before_insert();

create function stay_after_insert() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into folios (hotel_id, stay_id) values (new.hotel_id, new.id);
  update reservations set status = 'checked_in', room_id = new.room_id where id = new.reservation_id;
  return null;
end $$;
create trigger stays_after_insert after insert on stays for each row execute function stay_after_insert();

create function stay_before_update() returns trigger
language plpgsql set search_path = public as $$
begin
  if old.status = 'in_house' and new.status = 'checked_out' then
    if exists (select 1 from folios where stay_id = new.id and status <> 'closed') then
      raise exception 'settle and invoice the bill before check-out';
    end if;
    new.checked_out_at := coalesce(new.checked_out_at, now());
  end if;
  return new;
end $$;
create trigger stays_before_update before update on stays for each row execute function stay_before_update();

create function stay_after_update() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.status = 'in_house' and new.status = 'checked_out' then
    update reservations set status = 'checked_out' where id = new.reservation_id;
    update rooms set hk_status = 'dirty' where id = new.room_id;
    insert into housekeeping_tasks (hotel_id, room_id, note) values (new.hotel_id, new.room_id, 'Guest checked out');
    -- The card is marked ended in the log. This does NOT prove the lock refuses it;
    -- lock_enforcement stays as it was, and early check-out behaviour is to be confirmed.
    update key_cards set status = 'expired' where stay_id = new.id and status = 'active';
  end if;
  return null;
end $$;
create trigger stays_after_update after update on stays for each row execute function stay_after_update();

-- ───────── housekeeping from the phone ─────────
create function hk_start(p_task uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t housekeeping_tasks;
begin
  select * into t from housekeeping_tasks where id = p_task;
  if not found or app_role(t.hotel_id) is null or app_role(t.hotel_id) = 'accountant' then
    raise exception 'not allowed'; end if;
  update housekeeping_tasks set status = 'in_progress', started_at = now() where id = p_task and status = 'todo';
  update rooms set hk_status = 'in_progress' where id = t.room_id and hk_status = 'dirty';
end $$;

create function hk_finish(p_task uuid) returns void
language plpgsql security definer set search_path = public as $$
declare t housekeeping_tasks;
begin
  select * into t from housekeeping_tasks where id = p_task;
  if not found or app_role(t.hotel_id) is null or app_role(t.hotel_id) = 'accountant' then
    raise exception 'not allowed'; end if;
  update housekeeping_tasks set status = 'done', done_at = now(), done_by = auth.uid()
    where id = p_task and status in ('todo','in_progress');
  update rooms set hk_status = 'ready' where id = t.room_id;
end $$;

-- ───────── billing ─────────
-- Posts the room tariff to the bill once (nights come from the booking dates).
create function post_room_charges(p_stay uuid) returns uuid
language plpgsql set search_path = public as $$
declare st stays; res reservations; f folios; n int; cid uuid; rno text;
begin
  select * into st from stays where id = p_stay;
  if not found then raise exception 'stay not found'; end if;
  select * into res from reservations where id = st.reservation_id;
  select * into f from folios where stay_id = st.id;
  if f.status <> 'open' then raise exception 'bill is already closed'; end if;
  select id into cid from folio_charges where folio_id = f.id and category = 'room' and voided_at is null limit 1;
  if cid is not null then return cid; end if;
  select number into rno from rooms where id = st.room_id;
  n := greatest(1, res.check_out - res.check_in);
  insert into folio_charges (hotel_id, folio_id, category, description, amount, gst_rate, created_by)
  values (st.hotel_id, f.id, 'room',
          'Room ' || rno || ' tariff × ' || n || ' night' || case when n > 1 then 's' else '' end,
          res.nightly_rate * n, room_gst_rate(st.hotel_id, res.nightly_rate), auth.uid())
  returning id into cid;
  return cid;
end $$;

create function next_invoice_number(h uuid, s text, f text) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if app_role(h) is null then raise exception 'not allowed'; end if;
  insert into invoice_series (hotel_id, series, fy, next_number) values (h, s, f, 2)
  on conflict (hotel_id, series, fy) do update set next_number = invoice_series.next_number + 1
  returning next_number - 1 into n;
  return n;
end $$;

-- Closes the bill and writes the GST invoice (tax split equally into CGST and SGST).
-- Runs as the caller, so the caller's role rules apply. Number and invoice save together or not at all.
create function issue_invoice(p_folio uuid, p_series text default 'A', p_customer_gstin text default null) returns uuid
language plpgsql set search_path = public as $$
declare f folios; h hotels; res reservations; g guests; st stays;
  lines jsonb; taxable numeric; tax numeric; cg numeric; sg numeric; tot numeric; paid numeric;
  fyv text; num int; inv uuid;
begin
  if p_series !~ '^[A-Z0-9]{1,4}$' then raise exception 'series must be 1 to 4 capital letters or digits'; end if;
  select * into f from folios where id = p_folio;
  if not found then raise exception 'bill not found'; end if;
  if f.status = 'closed' then raise exception 'bill is already invoiced'; end if;
  select * into h   from hotels where id = f.hotel_id;
  select * into st  from stays where id = f.stay_id;
  select * into res from reservations where id = st.reservation_id;
  select * into g   from guests where id = res.guest_id;

  select coalesce(jsonb_agg(jsonb_build_object('description', description, 'category', category,
           'amount', amount, 'gst_rate', gst_rate, 'tax', round(amount * gst_rate / 100, 2)) order by created_at), '[]'),
         coalesce(sum(amount), 0), coalesce(sum(round(amount * gst_rate / 100, 2)), 0)
    into lines, taxable, tax
    from folio_charges where folio_id = f.id and voided_at is null;
  if taxable = 0 then raise exception 'nothing to invoice'; end if;

  cg := round(tax / 2, 2); sg := tax - cg; tot := taxable + tax;
  select coalesce(sum(case kind when 'payment' then amount else -amount end), 0) into paid from payments where folio_id = f.id;
  if paid < tot then raise exception 'balance due: %', tot - paid; end if;

  fyv := india_fy((now() at time zone h.timezone)::date);
  num := next_invoice_number(h.id, p_series, fyv);
  insert into invoices (hotel_id, folio_id, series, fy, number, invoice_no, issued_by, customer_name, customer_gstin,
                        lines, taxable, cgst, sgst, total)
  values (h.id, f.id, p_series, fyv, num, h.invoice_prefix || '/' || fyv || '/' || p_series || lpad(num::text, 4, '0'),
          auth.uid(), g.name, p_customer_gstin, lines, taxable, cg, sg, tot)
  returning id into inv;
  update folios set status = 'closed' where id = f.id;
  return inv;
end $$;

-- ───────── first-login setup (the wizard in the demo) ─────────
-- payload: { owner_name, hotel{name,city,phone,gstin,checkin,checkout}, language,
--            types[{name,rate}], rooms[{number,floor,type}], areas[name],
--            guest_areas[name], groups[{name,floors[int],areas[name]}],
--            tax{thr,low,high,other}, invoice_prefix }
create function create_hotel_from_setup(p jsonb) returns uuid
language plpgsql security definer set search_path = public as $$
declare u uuid := auth.uid(); h uuid; x jsonb; tid uuid; gid uuid; aid uuid; a text; fl int; i int := 0;
begin
  if u is null then raise exception 'not signed in'; end if;
  if coalesce(trim(p->'hotel'->>'name'), '') = '' then raise exception 'hotel name is required'; end if;
  if jsonb_array_length(coalesce(p->'types', '[]')) = 0 then raise exception 'add at least one room type'; end if;
  if jsonb_array_length(coalesce(p->'rooms', '[]')) = 0 then raise exception 'add at least one room'; end if;

  insert into hotels (name, city, phone, gstin, checkin_time, checkout_time, language, invoice_prefix, setup_done)
  values (trim(p->'hotel'->>'name'), p->'hotel'->>'city', p->'hotel'->>'phone', nullif(p->'hotel'->>'gstin', ''),
          coalesce((p->'hotel'->>'checkin')::time, '14:00'), coalesce((p->'hotel'->>'checkout')::time, '12:00'),
          coalesce(p->>'language', 'en'), coalesce(nullif(p->>'invoice_prefix', ''), 'INV'), true)
  returning id into h;

  if p ? 'tax' then
    update hotels set tax_rules = jsonb_build_object(
      'room_slab', jsonb_build_object('threshold_per_night', (p->'tax'->>'thr')::numeric,
                                      'rate_up_to', (p->'tax'->>'low')::numeric, 'rate_above', (p->'tax'->>'high')::numeric),
      'other_services', (p->'tax'->>'other')::numeric) where id = h;
  end if;

  insert into hotel_members (hotel_id, user_id, display_name, role) values (h, u, coalesce(p->>'owner_name', 'Owner'), 'owner');

  for x in select * from jsonb_array_elements(p->'types') loop
    i := i + 1;
    insert into room_types (hotel_id, name, base_rate, sort) values (h, x->>'name', (x->>'rate')::numeric, i);
  end loop;

  for x in select * from jsonb_array_elements(p->'rooms') loop
    select id into tid from room_types where hotel_id = h and name = x->>'type';
    if tid is null then raise exception 'room % uses unknown type %', x->>'number', x->>'type'; end if;
    insert into rooms (hotel_id, room_type_id, number, floor) values (h, tid, x->>'number', (x->>'floor')::int);
  end loop;

  for a in select jsonb_array_elements_text(coalesce(p->'areas', '[]')) loop
    insert into lock_areas (hotel_id, name) values (h, a);
  end loop;
  for a in select jsonb_array_elements_text(coalesce(p->'guest_areas', '[]')) loop
    select id into aid from lock_areas where hotel_id = h and name = a;
    if aid is null then raise exception 'guest area % is not a lock area', a; end if;
    insert into guest_area_access (hotel_id, area_id) values (h, aid);
  end loop;

  for x in select * from jsonb_array_elements(coalesce(p->'groups', '[]')) loop
    insert into card_groups (hotel_id, name) values (h, x->>'name') returning id into gid;
    for fl in select (jsonb_array_elements_text(coalesce(x->'floors', '[]')))::int loop
      insert into card_group_access (hotel_id, group_id, floor) values (h, gid, fl);
    end loop;
    for a in select jsonb_array_elements_text(coalesce(x->'areas', '[]')) loop
      select id into aid from lock_areas where hotel_id = h and name = a;
      if aid is null then raise exception 'group % uses unknown area %', x->>'name', a; end if;
      insert into card_group_access (hotel_id, group_id, area_id) values (h, gid, aid);
    end loop;
  end loop;

  insert into audit_log (hotel_id, actor, action, entity, entity_id, details)
  values (h, u, 'setup', 'hotels', h, jsonb_build_object('rooms', jsonb_array_length(p->'rooms')));
  return h;
end $$;

-- ───────── what the front desk board shows ─────────
-- Runs with the caller's access, so housekeeping sees rooms but not guest names.
create view room_board with (security_invoker = true) as
select r.hotel_id, r.id as room_id, r.number, r.floor, r.room_type_id, rt.name as type_name, rt.base_rate,
       case when r.out_of_order then 'out_of_order'
            when s.id is not null then 'in_house'
            when r.hk_status <> 'ready' then 'cleaning'
            when a.id is not null then 'arriving'
            else 'ready' end as status,
       r.hk_status, s.id as stay_id, s.expected_out_at, g.name as guest_name, a.id as arriving_reservation_id
from rooms r
join room_types rt on rt.id = r.room_type_id
join hotels h on h.id = r.hotel_id
left join stays s on s.room_id = r.id and s.status = 'in_house'
left join reservations rs on rs.id = s.reservation_id
left join guests g on g.id = rs.guest_id
left join reservations a on a.room_id = r.id and a.status = 'booked'
                        and a.check_in = (now() at time zone h.timezone)::date;
