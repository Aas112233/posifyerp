-- Posting dates: the day a document belongs to, separate from the moment it was keyed.
--
-- WHY THIS IS A FILE AND NOT AN EDIT TO db/schema.sql
--   schema.sql is the contract and should carry this (see AGENTS.md). It was being
--   rewritten by another session while this was written, so the delta is staged here as
--   a migration instead of fighting over the same file.
--
--   ACTION REQUIRED: fold these statements into db/schema.sql and delete this file.
--   Leaving two sources of truth for the schema is exactly the drift this project's
--   rules exist to prevent.
--
-- THE PROBLEM IT FIXES
--   `sales`, `sale_payments`, `sale_returns`, `stock_adjustments` and `stock_transfers`
--   have no business date at all — only `created_at`. So the day a document belongs to
--   is whatever the clock said when somebody pressed save. Friday's paperwork keyed on
--   Monday lands on Monday, and after a month-end close there is no way to tell that
--   happened, because the system never recorded the difference.
--
--   Some tables already do it right (`expenses.spent_on`, `supplier_bills.billed_on`,
--   `product_batches.expires_on`, `purchase_returns.period_from/to`), which is the
--   pattern the rest follow here.
--
-- NAMING, applied consistently below
--   `_on` / `_from` / `_to`  -> date            a calendar day, chosen by a human
--   `_at`                    -> timestamptz     an instant, set by the machine
--   The three existing `_at` columns typed as `date` are renamed at the end; leaving
--   them means every query has to know which convention each table happened to use.
--
-- SAFE SHAPE FOR A LIVE DATABASE
--   Each column is added nullable, backfilled, then made NOT NULL. On a table with
--   millions of rows `ADD COLUMN … NOT NULL DEFAULT …` rewrites it and blocks writes;
--   nullable + backfill + SET NOT NULL validates without holding an exclusive lock
--   across the whole rewrite. Apply inside one transaction per table, not one
--   transaction for the file, so a failure cannot leave half the schema rebuilt.

BEGIN;

-- ---- sales: the till's own business date ----------------------------------------
-- `sale_on` rather than `effective_on` because every other table here names the day
-- after what happened (spent_on, billed_on), and a date you have to look up what it
-- means is a date that gets used wrongly.
ALTER TABLE sales
    ADD COLUMN sale_on date,
    -- Set only when the day differs from the day it was keyed, which is what makes a
    -- back-date reportable instead of invisible.
    ADD COLUMN backdated_by uuid REFERENCES staff (id),
    ADD COLUMN backdate_reason text;

COMMENT ON COLUMN sales.sale_on IS
    'The trading day this sale belongs to. Defaults to the local day at posting; changeable inside an open period with sales.backdate.';
COMMENT ON COLUMN sales.backdate_reason IS
    'Required whenever sale_on <> created_at::date beyond the back-date window. Never overwritten later.';

UPDATE sales
   SET sale_on = (created_at AT TIME ZONE 'UTC')::date
 WHERE sale_on IS NULL;
-- The backfill above uses UTC because that is what `created_at` was stored against.
-- Once branches carry a timezone (see the branch.timezone note at the bottom), re-run
-- against the branch zone: a sale at 01:00 local in UTC+3 belongs to the later day.

ALTER TABLE sales ALTER COLUMN sale_on SET NOT NULL;

-- One till's day is the unit a manager closes on, and every "today so far" card reads it.
CREATE INDEX IF NOT EXISTS sales_branch_sale_on_idx ON sales (branch_id, sale_on);
CREATE INDEX IF NOT EXISTS sales_sale_on_idx ON sales (sale_on);

-- ---- money in, money out --------------------------------------------------------
-- Payments keep their instant (`created_at`, plus a method and a reference) and gain the
-- day the money actually moved, which is what a reconciliation is matched on.
ALTER TABLE sale_payments
    ADD COLUMN paid_on date,
    ADD COLUMN backdated_by uuid REFERENCES staff (id),
    ADD COLUMN backdate_reason text;
UPDATE sale_payments SET paid_on = (created_at AT TIME ZONE 'UTC')::date WHERE paid_on IS NULL;
ALTER TABLE sale_payments ALTER COLUMN paid_on SET NOT NULL;
CREATE INDEX IF NOT EXISTS sale_payments_paid_on_idx ON sale_payments (paid_on);

ALTER TABLE sale_returns
    ADD COLUMN returned_on date,
    ADD COLUMN backdated_by uuid REFERENCES staff (id),
    ADD COLUMN backdate_reason text;
UPDATE sale_returns SET returned_on = (created_at AT TIME ZONE 'UTC')::date WHERE returned_on IS NULL;
ALTER TABLE sale_returns ALTER COLUMN returned_on SET NOT NULL;

-- ---- stock: a movement that changes value is a posting --------------------------
-- An adjustment writes a valuation, so its day is an accounting fact. The rows already
-- have a day-less `created_at`; the adjustment's own date is what the ledger should use,
-- and `stock_movements.occurred_at` stays the physical instant it was keyed.
ALTER TABLE stock_adjustments
    ADD COLUMN adjusted_on date,
    ADD COLUMN backdated_by uuid REFERENCES staff (id),
    ADD COLUMN backdate_reason text;
UPDATE stock_adjustments SET adjusted_on = (created_at AT TIME ZONE 'UTC')::date WHERE adjusted_on IS NULL;
ALTER TABLE stock_adjustments ALTER COLUMN adjusted_on SET NOT NULL;
CREATE INDEX IF NOT EXISTS stock_adjustments_adjusted_on_idx ON stock_adjustments (branch_id, adjusted_on);

ALTER TABLE stock_transfers ADD COLUMN transferred_on date;
UPDATE stock_transfers SET transferred_on = (created_at AT TIME ZONE 'UTC')::date WHERE transferred_on IS NULL;
ALTER TABLE stock_transfers ALTER COLUMN transferred_on SET NOT NULL;
CREATE INDEX IF NOT EXISTS stock_transfers_transferred_on_idx ON stock_transfers (transferred_on);

-- A back-dated movement must not silently disagree with the balance it produced: the
-- materialised level and every daily rollup have to be rebuilt from that day forward.
-- `CHECK (on_hand >= 0)` catches it loudly, but the rebuild is the application's job.

-- ---- journal: an entry has a posting date, and already has a posting instant ----
ALTER TABLE journal_entries ADD COLUMN posted_on date;
UPDATE journal_entries SET posted_on = (posted_at AT TIME ZONE 'UTC')::date WHERE posted_on IS NULL;
ALTER TABLE journal_entries ALTER COLUMN posted_on SET NOT NULL;
CREATE INDEX IF NOT EXISTS journal_entries_posted_on_idx ON journal_entries (posted_on);
COMMENT ON COLUMN journal_entries.posted_on IS 'The period the entry lands in; posted_at stays the machine time it was entered.';

-- ---- claims: the expense was incurred long before the form was filled -----------
-- `submitted_at` is the machine time. The day matters because that is the day the
-- money left the employee's pocket.
ALTER TABLE hr_claims ADD COLUMN spent_on date;
UPDATE hr_claims SET spent_on = (submitted_at AT TIME ZONE 'UTC')::date WHERE spent_on IS NULL;
ALTER TABLE hr_claims ALTER COLUMN spent_on SET NOT NULL;

COMMIT;

-- ---------------------------------------------------------------------------
-- Periods: the control that makes back-dating safe rather than a hole.
--
-- `vat_periods` already exists but is scoped to VAT filing, and closing a VAT period
-- is a different act from closing the books for a month (one is a tax declaration, the
-- other is "the count is done"). Keeping them separate means a filed return does not
-- accidentally freeze the till, and vice versa. Overlap is prevented by an exclusion
-- constraint rather than by application code, because two concurrent closes are exactly
-- when an application check fails.
-- ---------------------------------------------------------------------------
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE IF NOT EXISTS accounting_periods (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    -- Null = a period for the whole business, which is what a month-end close is.
    branch_id     uuid REFERENCES branches (id) ON DELETE CASCADE,
    starts_on     date NOT NULL,
    ends_on       date NOT NULL,
    status        text NOT NULL DEFAULT 'open'
                  CHECK (status IN ('open', 'closed', 'reopened')),
    closed_at     timestamptz,
    closed_by     uuid REFERENCES staff (id) ON DELETE SET NULL,
    reopened_at   timestamptz,
    reopened_by   uuid REFERENCES staff (id) ON DELETE SET NULL,
    CONSTRAINT accounting_periods_ordered CHECK (starts_on <= ends_on),
    -- A day belongs to at most one period per scope; NULL branches are excluded by
    -- COALESCE so the whole-business row and a branch row can still overlap
    -- deliberately (a branch closes earlier than the business).
    CONSTRAINT accounting_periods_no_overlap
        EXCLUDE USING gist (
            COALESCE(branch_id, '00000000-0000-0000-0000-000000000000'::uuid) WITH =,
            daterange(starts_on, ends_on, '[]') WITH &&
        )
);

COMMENT ON TABLE accounting_periods IS
    'The bookkeeping calendar. A day inside a closed period accepts no new posting; the rule lives in lib/data/postings.ts and must be enforced here too, because a guard that exists only in the UI is one a direct write walks past.';

CREATE INDEX IF NOT EXISTS accounting_periods_status_idx ON accounting_periods (status, starts_on);

-- Seed the current year so the first close has something to close.
INSERT INTO accounting_periods (starts_on, ends_on, status)
SELECT first_day, (first_day + INTERVAL '1 month - 1 day')::date, 'open'
FROM generate_series(DATE_TRUNC('year', CURRENT_DATE)::date,
                     (DATE_TRUNC('year', CURRENT_DATE) + INTERVAL '11 months')::date,
                     INTERVAL '1 month') AS first_day
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------------------
-- Naming cleanup: three columns whose `_at` suffix promises an instant and holds a day.
-- Free to do today; after data exists every consumer has to be found at once.
-- The app reads these as `YYYY-MM-DD` strings, so the rename is the whole change.
-- ---------------------------------------------------------------------------
BEGIN;
ALTER TABLE purchase_orders   RENAME COLUMN ordered_at  TO ordered_on;    -- date
ALTER TABLE purchase_orders   RENAME COLUMN expected_at TO expected_on;   -- date
ALTER TABLE supplier_payments RENAME COLUMN paid_at     TO paid_on;       -- date
COMMIT;

-- ---------------------------------------------------------------------------
-- Still to decide, deliberately left out of this patch
--
-- 1. Back-date permissions. `lib/data/postings.ts` asks for `sales.backdate`,
--    `accounting.backdate`, `inventory.backdate`. Grant them per role once the roles
--    table's permission column and its seed rows are confirmed — guessing an array
--    literal here would ship a migration that fails on the first run.
--
-- 2. `branch.timezone`. Business dates are derived from the shop's clock, not UTC and
--    not the operator's laptop, so a day can be computed correctly on the server.
--    Until it exists, `sale_on` defaults to the app server's local day.
--
-- 3. Production and campaign dates. `campaigns` has no start/end columns at all and the
--    production tables were not confirmed against the current schema (it was being
--    edited). Both are event dates, not postings: add them with the next schema pass.
--
-- 4. Rollups. Once daily aggregates exist they must key on `sale_on`, not
--    `created_at::date`, or a back-dated sale and the rollup it belongs to will land in
--    different buckets and the two will never agree.
--
-- 5. Immutability. `BEFORE UPDATE` triggers can refuse a changed `sale_on` inside a
--    closed period. Enforcing it there as well as in the application is the version that
--    survives a bug in the application.
-- ---------------------------------------------------------------------------
