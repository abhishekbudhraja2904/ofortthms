-- Stage 1.25: a hotel on a trial is told so. Trial = licences.status 'trial' (already allowed by admin_save_subscription).
-- Nothing else changes: the date, the reminder, the grace days and the read-only rule work exactly as before.
-- Paying during the trial (Record payment) adds the paid period AFTER the trial's last day and makes the status 'active'.
create or replace function subscription_info(h uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare l licences; left_days int; st text;
begin
  select * into l from licences where hotel_id = h order by created_at desc limit 1;
  if not found then return jsonb_build_object('state', 'ok', 'days_left', null, 'valid_until', null, 'message', null, 'grace_days', 14, 'trial', false); end if;
  if l.status in ('suspended', 'cancelled') then st := 'read_only';
  elsif l.valid_until is null then st := 'ok';
  else
    left_days := l.valid_until - ist_today();
    if left_days > l.warn_days then st := 'ok';
    elsif left_days >= 0 then st := 'due_soon';
    elsif -left_days <= l.grace_days then st := 'overdue';
    else st := 'read_only';
    end if;
  end if;
  return jsonb_build_object('state', st, 'days_left', left_days, 'valid_until', l.valid_until, 'message', l.message,
                            'grace_days', l.grace_days, 'stopped', l.status in ('suspended', 'cancelled'), 'trial', l.status = 'trial');
end $$;
