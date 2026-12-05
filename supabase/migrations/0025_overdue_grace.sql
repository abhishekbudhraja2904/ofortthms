-- Reception home: how many minutes after the hotel's check-out time a guest still in the room shows as overdue.
-- The owner sets it under Hotel setup, next to the check-out time. Default 30 minutes, allowed 0 to 240.

alter table hotels add column if not exists overdue_grace_min integer not null default 30;

alter table hotels drop constraint if exists hotels_overdue_grace_min_check;
alter table hotels add constraint hotels_overdue_grace_min_check check (overdue_grace_min between 0 and 240);
