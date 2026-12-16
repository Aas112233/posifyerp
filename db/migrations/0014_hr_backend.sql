-- ===========================================================================
-- 0014 — The HR register: employees, leave and attendance on the server
--
-- WHAT THIS ADDS
--
--   * `leave_requests` gains the two things a decision needs and did not have: WHEN it
--     was decided and WHAT was said about it. `decided_by` already recorded who; a
--     decision with an actor and no time is not a record, it is a rumour, and one
--     employee withdrawing sick leave needs to be able to ask "who refused this, and
--     when" and get an answer.
--
--   * The list indexes for the three tables the HR screens walk by keyset. `attendance`
--     had no index at all — only the UNIQUE(staff_id, work_date) pair — so a page of
--     attendance was a sequential scan of a table that grows by one row per employee
--     per day, in whatever order the planner chose. `leave_requests` could only be
--     found by scanning for the same reason.
--
-- WHY NO ENTITLEMENT, NO PAY RATE AND NO ROSTER RULE IS HERE
--
--   The mock UI carried a `DEFAULT_LEAVE_ALLOWANCE` of 21 paid days a year and a
--   payroll rate of 35 an hour. Both were invented in the browser, in a file whose
--   whole job was to make a demo look like a shop, and neither was ever agreed with
--   the people who own the shop. A migration that copies the number 21 into a
--   column would turn a demo assumption into an accounting fact, and payroll that
--   pays 35 an hour is a legal document. So this migration moves the SCHEMA only:
--   it adds the decision trail and the indexes, and the services derive everything
--   else from what was actually typed in.
--
--   The same rule is why `employee_profiles.salary` is untouched: the column exists,
--   the seed exists, and neither is read or written by any endpoint. A salary is the
--   most sensitive field in the staff register, and no screen in this project has
--   earned the right to see it yet.
-- ===========================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- Who keyed the day in, and when it was last touched
--
-- `attendance` had no recorder and no clock of its own: a row said a person was in
-- at nine and out at five, and nothing said who wrote that down. The audit table
-- knows, but only by being searched for a target string. A day of hours that a
-- payroll run would read has to carry its recorder on the row.
-- ---------------------------------------------------------------------------
ALTER TABLE attendance
    ADD COLUMN recorded_by uuid REFERENCES staff (id),
    ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now();

COMMENT ON COLUMN attendance.recorded_by IS
    'Who keyed this day in. Null only for rows that predate this column.';
COMMENT ON COLUMN attendance.updated_at IS
    'When this entry was last corrected. A correction always carries its reason in the audit trail.';

-- ---------------------------------------------------------------------------
-- The leave decision trail
-- ---------------------------------------------------------------------------
ALTER TABLE leave_requests
    ADD COLUMN decided_at timestamptz,
    ADD COLUMN decision_note text;

COMMENT ON COLUMN leave_requests.decided_at IS
    'When the request was decided. Null while it is still pending; a decision with an actor and no time is not a record.';
COMMENT ON COLUMN leave_requests.decision_note IS
    'What the decider said. Free text, but it is the answer the employee is given when they ask.';

-- ---------------------------------------------------------------------------
-- The indexes the HR screens walk
-- ---------------------------------------------------------------------------
-- The attendance screen reads a date window, newest first. The window is a WHERE
-- clause on `work_date`, so the index leads with it.
CREATE INDEX attendance_work_date_idx ON attendance (work_date DESC, id DESC);

-- The leave screen reads the newest requests, per state, and one employee's own
-- history. Three different walks, three indexes: an index that had to cover all
-- three would be wide and would still be walked for only one of them.
CREATE INDEX leave_requests_created_idx ON leave_requests (created_at DESC, id DESC);
CREATE INDEX leave_requests_state_idx   ON leave_requests (state, created_at DESC);
CREATE INDEX leave_requests_staff_idx   ON leave_requests (staff_id, created_at DESC, id DESC);

-- The employee register is listed by name, case-folded, and the keyset cursor walks
-- that same order — a cursor has to walk the order the page displays, or a page
-- boundary silently skips a person.
CREATE INDEX staff_name_idx ON staff (lower(name), id);

COMMIT;
