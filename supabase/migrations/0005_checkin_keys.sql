-- OFORTT HMS · Stage 1.3 · check-in and key cards
-- Rules come from docs/lock-sdk-notes.md: every room has a lock number, every stay has a "dai"
-- (0-255) that all its keys share, and a key stops working only when a newer key with a different
-- dai is used at the door, a lost-card card is shown, or the card expires. Nothing here is instant.

alter table rooms add column lock_no  text check (lock_no ~ '^[0-9]{8}$');   -- 8 digits from the vendor's lock system
alter table rooms add column last_dai int  check (last_dai between 0 and 255);
create unique index rooms_lock_no_unique on rooms (hotel_id, lock_no) where lock_no is not null;

alter table stays add column dai int check (dai between 0 and 255);

alter table key_cards add column card_id   text;                                  -- card ID the encoder read back (8 chars)
alter table key_cards add column card_slot int  check (card_slot between 0 and 15);
alter table key_cards add column dai       int  check (dai between 0 and 255);    -- dai this card was written with
alter table key_cards add column deadbolt  boolean not null default true;
alter table key_cards add column public_doors boolean not null default true;

-- The board also shows the lock number so the front desk can see which rooms are not ready for keys.
create or replace view room_board with (security_invoker = true) as
select r.hotel_id, r.id as room_id, r.number, r.floor, r.room_type_id, rt.name as type_name, rt.base_rate,
       case when r.out_of_order then 'out_of_order'
            when s.id is not null then 'in_house'
            when r.hk_status <> 'ready' then 'cleaning'
            when a.id is not null then 'arriving'
            else 'ready' end as status,
       r.hk_status, s.id as stay_id, s.expected_out_at, g.name as guest_name, a.id as arriving_reservation_id,
       r.lock_no
from rooms r
join room_types rt on rt.id = r.room_type_id
join hotels h on h.id = r.hotel_id
left join stays s on s.room_id = r.id and s.status = 'in_house'
left join reservations rs on rs.id = s.reservation_id
left join guests g on g.id = rs.guest_id
left join reservations a on a.room_id = r.id and a.status = 'booked'
                        and a.check_in = (now() at time zone h.timezone)::date;

-- Next dai for a room. It always differs from the previous one, so the new guest's key
-- overwrites the old guest's key at the door as soon as it is used.
create function bump_room_dai(p_room uuid) returns int
language plpgsql set search_path = public as $$
declare d int;
begin
  update rooms set last_dai = (coalesce(last_dai, 0) + 1) % 256 where id = p_room returning last_dai into d;
  if d is null then raise exception 'room not found'; end if;
  return d;
end $$;

-- p: { reservation_id, room_id?, allow_dirty?, client_ref? }
-- Opens the stay (and with it the bill) and picks the stay's dai. Safe to retry with the same client_ref.
create function check_in(p jsonb) returns uuid
language plpgsql set search_path = public as $$
declare res reservations; h hotels; rm rooms; sid uuid; rid uuid; ref text := nullif(p->>'client_ref', '');
begin
  select * into res from reservations where id = (p->>'reservation_id')::uuid;
  if not found then raise exception 'booking not found'; end if;
  if ref is not null then
    select id into sid from stays where hotel_id = res.hotel_id and client_ref = ref;
    if sid is not null then return sid; end if;
  end if;
  if res.status <> 'booked' then raise exception 'booking is %, not open for check-in', res.status; end if;
  select * into h from hotels where id = res.hotel_id;
  if res.check_in > (now() at time zone h.timezone)::date then
    raise exception 'this booking starts on %, not today', res.check_in;
  end if;

  rid := coalesce(nullif(p->>'room_id', '')::uuid, res.room_id);
  if rid is null then raise exception 'choose a room before check-in'; end if;
  select * into rm from rooms where id = rid and hotel_id = res.hotel_id for update;
  if not found then raise exception 'room not found'; end if;
  if rm.hk_status <> 'ready' and coalesce((p->>'allow_dirty')::boolean, false) is not true then
    raise exception 'room % is not clean yet (%)', rm.number, rm.hk_status;
  end if;

  insert into stays (hotel_id, reservation_id, room_id, expected_out_at, client_ref, dai)
  values (res.hotel_id, res.id, rm.id,
          ((res.check_out + h.checkout_time)::timestamp at time zone h.timezone), ref, bump_room_dai(rm.id))
  returning id into sid;
  return sid;
end $$;

-- Gives the stay a new dai, used when a key is lost. Keys written with the old dai keep working
-- at a door until a key with the new dai is used there.
create function rekey_stay(p_stay uuid) returns int
language plpgsql set search_path = public as $$
declare st stays; d int;
begin
  select * into st from stays where id = p_stay and status = 'in_house';
  if not found then raise exception 'stay not found, or the guest has checked out'; end if;
  d := bump_room_dai(st.room_id);
  update stays set dai = d where id = st.id;
  return d;
end $$;

-- Records a card the encoder has written.
-- p: { stay_id, client_ref, card_id, card_slot?, dai, holder?, deadbolt?, public_doors?, reason? }
-- Any older active key of the stay written with a different dai is marked superseded. That is our
-- record only: the lock still accepts it until the new key has been used at the door.
create function register_card(p jsonb) returns uuid
language plpgsql set search_path = public as $$
declare st stays; g guests; kid uuid; ref text := nullif(p->>'client_ref', ''); d int := (p->>'dai')::int; old uuid;
begin
  if ref is null then raise exception 'client_ref is required'; end if;
  select id into kid from key_cards where hotel_id = (select hotel_id from stays where id = (p->>'stay_id')::uuid) and client_ref = ref;
  if kid is not null then return kid; end if;
  select * into st from stays where id = (p->>'stay_id')::uuid;
  if not found or st.status <> 'in_house' then raise exception 'stay not found, or the guest has checked out'; end if;
  if st.expected_out_at <= now() then
    raise exception 'the check-out time for this stay has passed, so a key would not open the door';
  end if;
  if d is null then raise exception 'dai is required'; end if;
  if d <> st.dai then raise exception 'dai % is not the stay''s current dai', d; end if;
  if nullif(p->>'card_id', '') is null then raise exception 'card_id is required: verify the card first'; end if;
  select g2.* into g from reservations r join guests g2 on g2.id = r.guest_id where r.id = st.reservation_id;

  insert into key_cards (hotel_id, client_ref, card_type, room_id, stay_id, holder, valid_from, valid_until,
                         lock_card_ref, card_id, card_slot, dai, deadbolt, public_doors, issued_by)
  values (st.hotel_id, ref, 'guest', st.room_id, st.id, coalesce(nullif(p->>'holder', ''), g.name),
          st.checked_in_at, st.expected_out_at, p->>'card_id', p->>'card_id', (p->>'card_slot')::int, d,
          coalesce((p->>'deadbolt')::boolean, true), coalesce((p->>'public_doors')::boolean, true), auth.uid())
  returning id into kid;

  for old in select id from key_cards where stay_id = st.id and status = 'active' and id <> kid and dai is distinct from d loop
    update key_cards set status = 'cancelled', cancelled_at = now(), cancelled_by = auth.uid(), replaced_by = kid,
           cancel_reason = coalesce(nullif(trim(p->>'reason'), ''), 'Replaced by a newer key')
     where id = old;                                  -- lock_enforcement stays 'unconfirmed'
  end loop;
  return kid;
end $$;

grant execute on function bump_room_dai(uuid), check_in(jsonb), rekey_stay(uuid), register_card(jsonb) to authenticated;
