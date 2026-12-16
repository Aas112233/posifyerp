-- ===========================================================================
-- 0020 — The index the staff sign-in read needs
--
-- WHY THIS INDEX AND NOT ANOTHER
--   `/staff` answers one question per row: when did we last see this person. That is
--   `max(last_seen_at)` over their `app_sessions` rows, and the only index on that table's
--   `staff_id` is `app_sessions_active_idx`, which is PARTIAL — `(staff_id) WHERE
--   revoked_at IS NULL`. Perfect for "how many live sessions", useless for "last seen",
--   because the person who signed out an hour ago is exactly the row that query needs and
--   a partial index cannot see it.
--
--   So the read would fall back to walking every session the person has ever had. The
--   cleanup job removes revoked rows, but `npm run db:maintenance` is an operator action
--   and the server's own sweep is not scheduled yet: on a self-hosted install the history
--   accumulates, and "bounded in practice" is the phrase 0006 refuses to accept for a
--   screen an owner opens every morning.
--
--   The rule stays the one 0006 states: index a read that exists today. `DESC` matches the
--   ordering the screen shows and the sessions endpoint walks (`last_seen_at DESC, id`), so
--   one index serves both. Nothing else is added here: `staff` keeps walking
--   `staff_name_idx`, and `staff.pos_user_id` is already unique.
-- ===========================================================================

BEGIN;

CREATE INDEX app_sessions_staff_seen_idx ON app_sessions (staff_id, last_seen_at DESC);

COMMIT;
