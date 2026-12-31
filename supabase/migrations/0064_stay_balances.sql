-- 0064: one call that gives the amount owed for many guests at once.
-- The Today and Home pages used to open every in-house guest's full bill (6 to 8 requests each) just to read the balance.
-- This posts any missing room tariff first (as opening a bill does), then reads all balances together.
create function stay_balances(p_stays uuid[]) returns table(r_stay uuid, r_balance numeric)
language plpgsql set search_path = public as $$
declare s uuid;
begin
  if p_stays is null or coalesce(array_length(p_stays, 1), 0) = 0 then return; end if;
  if array_length(p_stays, 1) > 500 then raise exception 'too many stays at once'; end if;
  for s in select st.id from stays st join folios f on f.stay_id = st.id
           where st.id = any(p_stays) and st.status = 'in_house' and f.status = 'open' loop
    perform post_room_charges(s);
  end loop;
  return query select fs.stay_id, fs.balance from folio_summary fs where fs.stay_id = any(p_stays);
end $$;
revoke all on function stay_balances(uuid[]) from public, anon;
grant execute on function stay_balances(uuid[]) to authenticated;
