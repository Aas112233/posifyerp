-- ===========================================================================
-- 0008 — Retention sweeps, defined once, in the database
--
-- WHY THESE TABLES NEED A SWEEP AT ALL
--   `app_sessions`, `idempotency_keys` and `pos_login_attempts` are append-mostly
--   bookkeeping: nothing in a shop's normal use ever makes an old row useful again.
--   A login row from March answers no question in June — the lockout it was counted
--   toward expires in fifteen minutes — and a revoked session is a row whose entire
--   purpose was to say "this token is finished", a sentence that stops needing to be
--   readable once the token has stopped being presented. Left alone these three tables
--   grow for as long as the shop trades, and their indexes grow with them, on the hot
--   path of every sign-in and every money write.
--
-- WHY THE RULE LIVES HERE AND NOT IN THE CALLER
--   Two things must apply the same rule: the application (`purgeExpiredSessions()` in
--   `src/lib/server/security/session.ts`, `purgeExpiredClaims()` in
--   `src/lib/server/security/idempotency.ts`) and `npm run db:maintenance`, a scheduled
--   command that runs in plain Node, outside the Next.js process. The obvious shortcut is
--   to copy the DELETE into the script. That is how a retention rule gets two definitions:
--   one is edited, the other silently keeps doing the old thing, and the difference is
--   invisible until somebody asks why sessions vanish at different ages depending on who
--   cleaned up. So each rule is stated once, as a function, and both callers say
--   `SELECT pos_purge_*(...)`. The same reason put the drawer formula in `v_pos_drawer`
--   (0004) and the "which card" rule in a CHECK constraint (0007) rather than in TypeScript.
--
-- WHY NOT `pos_audit_events`, and why that is not an oversight
--   It has a `BEFORE UPDATE OR DELETE` trigger that raises
--   "pos_audit_events is append-only" (0001). This migration does not work around it, add a
--   role that bypasses it, or delete audit rows "older than N years". A shop's financial
--   history does not get a retention policy written by the tool that would have to enforce
--   it; when the owner decides one, that decision belongs in its own migration with its own
--   reasoning, and until then the sweep stops at the boundary the schema drew.
--
-- WHY BATCHED RATHER THAN "DELETE EVERYTHING DUE"
--   A single unbounded DELETE of a million rows holds locks for a million-row worth of
--   time and bloats the table for the next reader. Each function takes a limit, deletes at
--   most that many, and reports the count; a scheduled job that runs nightly converges
--   without ever producing one statement long enough to be felt at the counter. Sessions
--   additionally use `FOR NO KEY UPDATE SKIP LOCKED`, so a sweep running while a cashier is
--   signing in passes over the row being read instead of queueing behind it — the sweep may
--   leave a row for tomorrow, which costs nothing, rather than stall a sale, which does not.
-- ===========================================================================

BEGIN;

-- ---------------------------------------------------------------------------
-- Sessions
--
-- Two kinds of row are garbage, and they are not the same rule:
--
--   revoked_at IS NOT NULL
--     The row has already delivered its verdict. Keeping it does not make the token
--     harder to use — it makes the table longer. (Rotated rows land here too; the
--     `rotated_from_id` foreign key is ON DELETE SET NULL, so retiring an ancestor
--     cannot orphan a live descendant, it only stops the lineage being walkable after
--     the ancestor is gone, which is the trade the key was designed for.)
--
--   absolute_expires_at older than seven days
--     A session that blew its absolute deadline and was never noticed. The seven days
--     is deliberately a grace period and not zero: `loadPrincipal` revokes on first
--     touch, so a row in this state is one whose owner simply never came back, and
--     giving it a week keeps "when did this person's access actually end" answerable
--     for a week after the fact.
--
-- `expires_at` (the idle deadline) is NOT a deletion condition: an idle-expired session
-- that has not reached its absolute deadline can still be revived only by signing in
-- again, but its row is still the record of a live credential and is kept.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pos_purge_expired_sessions(p_limit integer DEFAULT 500)
RETURNS integer
LANGUAGE plpgsql
AS $$
DECLARE
    ids     uuid[];
    removed integer;
BEGIN
    -- Two statements rather than `DELETE ... WHERE id IN (SELECT ...)`: the inner
    -- SELECT locks, and a DELETE cannot carry a locking clause. `array_agg` over a
    -- locked sub-select keeps both halves in one call while still bounded by p_limit.
    SELECT array_agg(id) INTO ids
      FROM (
            SELECT id
              FROM app_sessions
             WHERE revoked_at IS NOT NULL
                OR absolute_expires_at < now() - INTERVAL '7 days'
             ORDER BY absolute_expires_at
             LIMIT p_limit
               FOR NO KEY UPDATE SKIP LOCKED
           ) AS due;

    IF ids IS NULL OR cardinality(ids) = 0 THEN
        RETURN 0;
    END IF;

    DELETE FROM app_sessions WHERE id = ANY (ids);
    GET DIAGNOSTICS removed = ROW_COUNT;
    RETURN removed;
END;
$$;

COMMENT ON FUNCTION pos_purge_expired_sessions(integer) IS
    'Deletes at most p_limit session rows that are revoked or more than seven days past their absolute expiry, skipping rows another sweep or request has locked. Returns the number deleted. The retention rule lives here and nowhere else: session.ts and scripts/db-maintenance.mjs both call this.';

-- ---------------------------------------------------------------------------
-- Idempotency claims
--
-- `expires_at` on this table is already the answer to "how long must a replay be
-- recognised?" — the write path refuses a second attempt for the same key until then.
-- Once it has passed, the row cannot protect anything: the window during which a
-- duplicate POST was possible is over. Deleting is therefore not a relaxation of the
-- control, it is the control finishing. Note what this means for the person reading
-- the table: the absence of a key after the sweep is not evidence that the request
-- never happened, which is exactly why the durable record of a sale is the `sales`
-- row and its audit event, not this table.
--
-- Kept as one statement: the `USING` joins on the composite primary key
-- (staff_id, key), so two sweepers running concurrently cannot both claim the same
-- row, and neither needs a locking clause.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pos_purge_expired_claims(p_limit integer DEFAULT 1000)
RETURNS integer
LANGUAGE sql
AS $$
    WITH due AS (
        SELECT staff_id, key
          FROM idempotency_keys
         WHERE expires_at < now()
         ORDER BY expires_at
         LIMIT p_limit
    ), removed AS (
        DELETE FROM idempotency_keys k
          USING due d
         WHERE k.staff_id = d.staff_id AND k.key = d.key
        RETURNING 1
    )
    SELECT count(*)::integer FROM removed;
$$;

COMMENT ON FUNCTION pos_purge_expired_claims(integer) IS
    'Deletes at most p_limit idempotency claims whose replay window has closed, oldest first. Returns the number deleted. A claim is never removed while it can still stop a duplicate sale.';

-- ---------------------------------------------------------------------------
-- Login attempts
--
-- The window must be comfortably longer than every decision the data feeds. The
-- longest one in the codebase is `RATE.signInPerStaff` — five failures over fifteen
-- minutes — so ninety days is three orders of magnitude past the point where the row
-- affects an answer, while still letting an owner ask "has anyone been guessing at the
-- till accounts this quarter?".
--
-- Both outcomes are aged out together. Failed attempts are the security-relevant ones,
-- but a window that only ever trimmed successes would leave the attacker's rows
-- accumulating forever, which is the opposite of what a retention sweep is for. The
-- durable record of a suspicious period is `pos_audit_events` and the fact that this
-- table exists to be swept is precisely why it is not that record.
-- ---------------------------------------------------------------------------
CREATE FUNCTION pos_purge_login_attempts(p_keep_days integer DEFAULT 90, p_limit integer DEFAULT 10000)
RETURNS integer
LANGUAGE plpgsql
AS $$
DECLARE
    ids     bigint[];
    removed integer;
BEGIN
    IF p_keep_days < 1 THEN
        RAISE EXCEPTION 'pos_purge_login_attempts: a retention window below one day would erase the lockout history the table exists to keep';
    END IF;

    SELECT array_agg(id) INTO ids
      FROM (
            SELECT id
              FROM pos_login_attempts
             WHERE at < now() - make_interval(days => p_keep_days)
             ORDER BY at
             LIMIT p_limit
           ) AS due;

    IF ids IS NULL OR cardinality(ids) = 0 THEN
        RETURN 0;
    END IF;

    DELETE FROM pos_login_attempts WHERE id = ANY (ids);
    GET DIAGNOSTICS removed = ROW_COUNT;
    RETURN removed;
END;
$$;

COMMENT ON FUNCTION pos_purge_login_attempts(integer, integer) IS
    'Deletes login attempts older than p_keep_days, in bounded batches. Refuses a window below one day: inside the lockout horizon the rows are not history, they are the lockout.';

COMMIT;

-- ===========================================================================
-- What this migration does NOT do
--
--   * It does not schedule anything. A database function is a capability, not a job.
--     `npm run db:maintenance` is the caller; db/README.md records how to run it
--     nightly on the shop's own machine.
--   * It does not touch `pos_audit_events`, `gift_card_entries`,
--     `loyalty_entries`, `stock_movements` or `journal_lines`. Those are the
--     accounting record; erasing them is a business decision this file refuses to
--     make on the owner's behalf.
--   * It does not VACUUM or ANALYZE. autovacuum is on by default and these deletes are
--     small and periodic, which is exactly the load pattern it handles well; an
--     explicit VACUUM also cannot run inside a transaction block, so putting one here
--     would have failed at the first `npm run db:migrate`.
-- ===========================================================================
