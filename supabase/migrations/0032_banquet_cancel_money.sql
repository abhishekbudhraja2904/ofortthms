-- Money on a cancelled banquet event: give it back (a normal refund on the bill, already allowed) or keep some of it.
-- Kept money stays on the cancelled event's bill and is recorded here; the owner's approval rule applies, like a refund.
alter table banquet_events add column kept_amount numeric(12,2) not null default 0 check (kept_amount >= 0);
alter table banquet_events add column kept_note text;
alter table banquet_events add column kept_at timestamptz;

drop trigger if exists banquet_keep_guard on banquet_events;
create trigger banquet_keep_guard before update of kept_amount on banquet_events
  for each row when (new.kept_amount > old.kept_amount) execute function approval_guard();

create or replace function keep_banquet_money(p_event uuid, p_amount numeric, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare e banquet_events; s folio_summary;
begin
  select * into e from banquet_events where id = p_event;
  if not found then raise exception 'event not found'; end if;
  if coalesce(app_role(e.hotel_id), '') not in ('owner', 'manager', 'front_desk') then raise exception 'not allowed'; end if;
  if hotel_read_only(e.hotel_id) then raise exception 'subscription on hold'; end if;
  if e.status <> 'cancelled' then raise exception 'only a cancelled event can keep the money'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'amount must be more than zero'; end if;
  select * into s from folio_summary where folio_id = e.folio_id;
  if p_amount > s.paid - e.kept_amount then
    raise exception 'only % is held for this event', s.paid - e.kept_amount;
  end if;
  update banquet_events set kept_amount = kept_amount + p_amount, kept_note = nullif(trim(coalesce(p_note, '')), ''), kept_at = now() where id = e.id;
end $$;
revoke all on function keep_banquet_money(uuid, numeric, text) from public;
grant execute on function keep_banquet_money(uuid, numeric, text) to authenticated;

create or replace view banquet_list with (security_invoker = true) as
select e.id, e.hotel_id, e.hall_id, hl.name as hall, e.folio_id, e.event_date, e.slot, e.start_time, e.end_time, e.name, e.event_type,
       e.customer_name, e.phone, e.guests, e.status, e.notes, e.created_at, f.status as bill_status,
       s.taxable, s.tax, s.total, s.paid, s.balance, i.invoice_no, e.group_id, e.kept_amount
from banquet_events e
join halls hl on hl.id = e.hall_id
join folios f on f.id = e.folio_id
join folio_summary s on s.folio_id = f.id
left join invoices i on i.folio_id = f.id;
grant select on banquet_list to authenticated;
