# Stage 1.5: housekeeping and room layout

No new SQL. Uses `hk_start` and `hk_finish` (0002) and the `rooms` table rules (0003).

## Housekeeping page
- Lists rooms waiting to be cleaned (tasks made automatically at check-out), plus rooms cleaned in the last 24 hours.
- Start cleaning, then Mark ready. Marking ready makes the room Ready on the front desk.
- No guest names are shown. Works on a phone-width screen.
- Not built yet: assigning a task to a person, manager inspection, a manual "request cleaning" button.

## Rooms and floors page (owner and manager)
- Add rooms to any floor; a new floor number makes a new floor. Numbers continue after the highest on that floor (floor 2 with 204 as last gets 205, 206).
- Change a room's type.
- Remove a room only if it has no bookings or stays on record. Otherwise: mark it out of order.
- Setup wizard: each floor can have its own room count (usual count plus per-floor override).

## Tested
Data layer: 26 checks (housekeeping flow, add/remove/retype rooms). Headless browser: both pages on a phone-size screen.
NOT tested against live Supabase: `listHousekeeping` query and room insert/delete under the real access rules.
