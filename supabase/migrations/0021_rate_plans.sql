-- Rate plans: seasons, weekend rates and meal plans, kept as one note on the hotel.
-- Only the owner can change it (the existing owner-only update rule on hotels covers this).
alter table hotels add column if not exists pricing jsonb not null default '{"rules":[],"meals":[]}'::jsonb;
