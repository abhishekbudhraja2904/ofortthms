-- Lost master (or other staff) card: remember when the lost-card card was made and the doors where it has been shown.
-- A lock only forgets a lost card at a door where the lost-card card was used, so the HMS keeps a checklist of doors.
alter table staff_cards add column block_card_made_at timestamptz;
alter table staff_cards add column blocked_doors text[] not null default '{}';
