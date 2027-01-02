-- Speed at scale. Found by loading 10 busy hotels (200,000 bookings) into a local copy:
-- 1. Every permission rule said "app_role(hotel_id) is one of ...". That runs a function on every row, so the database
--    cannot jump to one hotel's rows: each screen read all hotels' rows and threw the others away, and got slower with
--    every hotel added. The same rule is now written as "hotel_id is one of MY hotels for these roles", which the
--    database can use with its hotel indexes. Who can see or change what does not change.
-- 2. folio_summary added up every bill in the system before picking the one asked for. It now looks at one bill at a time.
-- 3. A few indexes so lists sorted by date (invoices, payments, stays, charges) do not sort everything first.

-- The hotels this person belongs to with one of the given roles. Stable, so the database evaluates it once per query.
create function app_hotels(roles text[]) returns uuid[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(hotel_id), '{}'::uuid[]) from hotel_members
   where user_id = auth.uid() and active and role = any(roles)
$$;
revoke all on function app_hotels(text[]) from public, anon;
grant execute on function app_hotels(text[]) to authenticated;

do $$
declare r record; q text; w text; ncount int := 0;
  allroles constant text := $a$ARRAY['owner','manager','front_desk','housekeeping','accountant']$a$;
begin
  for r in select * from pg_policies where schemaname = 'public' and (coalesce(qual,'') || coalesce(with_check,'')) ~ 'app_role\(' loop
    q := r.qual; w := r.with_check;
    -- app_role(col) = ANY ('{a,b}'::text[])   and   app_role(col) = ANY (ARRAY['a'::text, 'b'::text])
    q := regexp_replace(q, 'app_role\((hotel_id|id)\) = ANY \(((?:''\{[^}]*\}''::text\[\])|(?:ARRAY\[[^\]]*\]))\)', '\1 = ANY (app_hotels(\2))', 'g');
    w := regexp_replace(w, 'app_role\((hotel_id|id)\) = ANY \(((?:''\{[^}]*\}''::text\[\])|(?:ARRAY\[[^\]]*\]))\)', '\1 = ANY (app_hotels(\2))', 'g');
    -- app_role(col) = 'owner'
    q := regexp_replace(q, 'app_role\((hotel_id|id)\) = ''([a-z_]+)''::text', '\1 = ANY (app_hotels(ARRAY[''\2'']))', 'g');
    w := regexp_replace(w, 'app_role\((hotel_id|id)\) = ''([a-z_]+)''::text', '\1 = ANY (app_hotels(ARRAY[''\2'']))', 'g');
    -- app_role(col) is not null
    q := regexp_replace(q, 'app_role\((hotel_id|id)\) IS NOT NULL', '\1 = ANY (app_hotels(' || allroles || '))', 'g');
    w := regexp_replace(w, 'app_role\((hotel_id|id)\) IS NOT NULL', '\1 = ANY (app_hotels(' || allroles || '))', 'g');
    if q is distinct from r.qual or w is distinct from r.with_check then
      execute format('alter policy %I on %I.%I%s%s', r.policyname, r.schemaname, r.tablename,
        case when q is not null then ' using (' || q || ')' else '' end,
        case when w is not null then ' with check (' || w || ')' else '' end);
      ncount := ncount + 1;
    end if;
  end loop;
  raise notice 'rewrote % permission rules', ncount;
end $$;

-- One bill at a time. Same columns and same numbers as before.
create or replace view folio_summary with (security_invoker = true) as
select f.id as folio_id, f.hotel_id, f.stay_id, f.status,
       coalesce(c.taxable, 0) as taxable,
       coalesce(c.tax, 0) as tax,
       coalesce(c.taxable, 0) + coalesce(c.tax, 0) as total,
       coalesce(p.paid, 0) as paid,
       coalesce(c.taxable, 0) + coalesce(c.tax, 0) - coalesce(p.paid, 0) as balance
from folios f
left join lateral (
  select sum(x.amount) as taxable, sum(round(x.amount * x.gst_rate / 100, 2)) as tax
    from folio_charges x
   where x.voided_at is null and ((x.folio_id = f.id and x.bill_to is null) or x.bill_to = f.id)) c on true
left join lateral (
  select sum(case y.kind when 'payment' then y.amount else -y.amount end) as paid
    from payments y where y.folio_id = f.id) p on true;

-- Lists sorted or filtered by date, per hotel.
create index invoices_hotel_issued_idx on invoices (hotel_id, issued_at desc);
create index payments_hotel_received_idx on payments (hotel_id, received_at);
create index folio_charges_hotel_date_idx on folio_charges (hotel_id, charge_date) where voided_at is null;
create index stays_hotel_checked_in_idx on stays (hotel_id, checked_in_at);
create index reservations_hotel_status_checkin_idx on reservations (hotel_id, status, check_in);
