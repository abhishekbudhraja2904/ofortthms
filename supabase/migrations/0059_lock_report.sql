-- 0059: lock report. One read-only function: which room each lock is on, and every card and phone key given in the period.
-- The door history and battery levels come from the lock system through the Worker; this only supplies what the database knows.
-- Same people as phone keys (owner, manager, front desk, hotel has the feature). Reading stays allowed when the subscription has ended.

create or replace function lock_report_base(p_days int default 7) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare h uuid; d int := least(greatest(coalesce(p_days, 7), 1), 90); since timestamptz;
begin
  select hotel_id into h from hotel_members where user_id = auth.uid() and active and role in ('owner','manager','front_desk') limit 1;
  if h is null then raise exception 'not allowed'; end if;
  if not hotel_has(h, 'phone_keys') then raise exception 'Phone keys are not in this hotel''s plan'; end if;
  since := now() - make_interval(days => d);
  return jsonb_build_object(
    'locks', coalesce((select jsonb_agg(jsonb_build_object('lock_id', l.ttlock_lock_id, 'room', r.number, 'floor', r.floor) order by r.number)
                       from phone_locks l join rooms r on r.id = l.room_id and r.hotel_id = l.hotel_id where l.hotel_id = h), '[]'::jsonb),
    'cards', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'room', r.number, 'lock_id', c.ttlock_lock_id, 'card_number', c.card_number,
                         'guest', g.name, 'created_at', c.created_at, 'ends_at', c.ends_at, 'status', c.status, 'removed_at', c.removed_at) order by c.created_at desc)
                       from stay_cards c join rooms r on r.id = c.room_id and r.hotel_id = c.hotel_id
                       join stays s on s.id = c.stay_id and s.hotel_id = c.hotel_id
                       join reservations v on v.id = s.reservation_id and v.hotel_id = s.hotel_id
                       join guests g on g.id = v.guest_id and g.hotel_id = v.hotel_id
                       where c.hotel_id = h and (c.created_at >= since or c.status = 'active')), '[]'::jsonb),
    'phone_keys', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'room', r.number, 'lock_id', k.ttlock_lock_id, 'receiver', k.receiver,
                         'guest', g.name, 'created_at', k.created_at, 'ends_at', k.ends_at, 'status', k.status, 'removed_at', k.removed_at) order by k.created_at desc)
                       from phone_keys k join rooms r on r.id = k.room_id and r.hotel_id = k.hotel_id
                       join stays s on s.id = k.stay_id and s.hotel_id = k.hotel_id
                       join reservations v on v.id = s.reservation_id and v.hotel_id = s.hotel_id
                       join guests g on g.id = v.guest_id and g.hotel_id = v.hotel_id
                       where k.hotel_id = h and (k.created_at >= since or k.status = 'active')), '[]'::jsonb)
  );
end $$;

revoke all on function lock_report_base(int) from public, anon;
grant execute on function lock_report_base(int) to authenticated;
