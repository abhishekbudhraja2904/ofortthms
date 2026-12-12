-- 0038: the staff functions added in 0037 can be called only by signed-in people (they also check the role inside).
-- Only the four public functions stay open to visitors who are not signed in. Already applied to the live project with 0037.
revoke execute on function ensure_public_slug(), save_form_c(uuid, jsonb), checkin_link(uuid), form_c_clean(jsonb) from public, anon;
grant execute on function ensure_public_slug(), save_form_c(uuid, jsonb), checkin_link(uuid) to authenticated;
revoke select on form_c_list from anon;
