-- OFORTT HMS · Stage 1.10 · opening float and petty cash in the day-close cash count
-- Cash expected in the drawer = opening float + cash received - cash refunded - petty cash paid out that day.
-- Both new numbers are optional (default 0), so older callers and older closed days still work.
-- p: { business_date, counted_cash, opening_float?, petty_cash?, note? }
create or replace function close_day(p jsonb) returns jsonb
language plpgsql set search_path = public as $$
declare h uuid; hrole text; tz text; d date; today date; counted numeric; expected numeric; s jsonb; dues numeric; at_ timestamptz;
        opening numeric; petty numeric;
begin
  select hotel_id, role into h, hrole from hotel_members where user_id = auth.uid() order by hotel_id limit 1;
  if h is null then raise exception 'not allowed'; end if;
  if hrole not in ('owner', 'manager', 'front_desk') then raise exception 'not allowed: your role cannot close a day'; end if;
  select timezone into tz from hotels where id = h;
  today := (now() at time zone tz)::date;

  d := nullif(p->>'business_date', '')::date;
  if d is null then raise exception 'business_date is required'; end if;
  if d > today then raise exception 'a day that has not started cannot be closed'; end if;
  if exists (select 1 from day_closes where hotel_id = h and business_date = d) then raise exception 'day % is already closed', d; end if;
  if p->>'counted_cash' is null or p->>'counted_cash' = '' then raise exception 'counted_cash is required (enter 0 if no cash was handled)'; end if;
  counted := (p->>'counted_cash')::numeric;
  if counted < 0 then raise exception 'counted_cash must be 0 or more'; end if;
  opening := coalesce(nullif(p->>'opening_float', '')::numeric, 0);
  petty := coalesce(nullif(p->>'petty_cash', '')::numeric, 0);
  if opening < 0 then raise exception 'opening_float must be 0 or more'; end if;
  if petty < 0 then raise exception 'petty_cash must be 0 or more'; end if;

  s := day_summary(h, d);
  expected := opening - petty + coalesce((select (e->>'amount')::numeric from jsonb_array_elements(s->'by_mode') e where e->>'mode' = 'cash'), 0);
  select coalesce(sum(balance), 0) into dues
    from folio_summary fs join stays st on st.id = fs.stay_id where fs.hotel_id = h and st.status = 'in_house' and fs.balance > 0;
  s := s || jsonb_build_object('opening_float', opening, 'petty_cash', petty,
                               'expected_cash', expected, 'counted_cash', counted, 'difference', counted - expected,
                               'dues_at_close', dues, 'note', nullif(trim(coalesce(p->>'note', '')), ''));
  insert into day_closes (hotel_id, business_date, closed_by, summary) values (h, d, auth.uid(), s) returning closed_at into at_;
  perform write_audit(h, 'close_day', jsonb_build_object('business_date', d, 'difference', counted - expected, 'opening_float', opening, 'petty_cash', petty));
  return jsonb_build_object('business_date', d, 'closed_at', at_, 'summary', s);
end $$;
