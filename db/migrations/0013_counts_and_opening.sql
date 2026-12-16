-- 0013: what a stock count and an opening entry need that the baseline left half-drawn.
--
-- The baseline shaped `stock_counts` and `stock_count_lines` for a counting workflow
-- (snapshot, count, approve) but nothing ever wrote them, and the opening-stock screen
-- moved `on_hand` with NO movement row at all — a shelf that gains value the ledger
-- cannot explain. Both screens are being pointed at the database now, so both get the
-- honest version: every quantity change is a ledger row with an actor, and the count's
-- variance is recomputable from the document that caused it.

-- ---------------------------------------------------------------------------
-- Movement vocabulary
-- ---------------------------------------------------------------------------
-- A count correction and an opening entry are neither a sale, nor a purchase, nor a
-- hand-typed adjustment. Folding them into 'adjustment' would make the ledger agree with
-- today's sloppy screen but disagree with the question an auditor asks ("how much of the
-- book-to-shelf gap was ever reviewed?"). Two new values, added the additive way — no
-- existing row changes meaning.
--
-- NOTE: ALTER TYPE ... ADD VALUE cannot be USED inside the same transaction it runs in;
-- nothing in this file uses the new values, only the services written after it.
ALTER TYPE movement_type ADD VALUE IF NOT EXISTS 'opening';
ALTER TYPE movement_type ADD VALUE IF NOT EXISTS 'count';

-- ---------------------------------------------------------------------------
-- stock_counts: the paper, and who signed it
-- ---------------------------------------------------------------------------
-- The mock carried a free-text note and an approval instant in nothing at all: the row
-- only said WHO approved. A count sheet without the reason for a re-count and without a
-- time between "pending" and "approved" is a formality nobody can audit.
ALTER TABLE stock_counts ADD COLUMN IF NOT EXISTS notes text;
ALTER TABLE stock_counts ADD COLUMN IF NOT EXISTS approved_at timestamptz;

-- One line per product per sheet. Without it, the same product counted twice by two
-- staff lands as two rows with two different `expected_qty` (the shelf moved between
-- snapshots) and the approval posts both variances — stock moves twice for one product.
CREATE UNIQUE INDEX IF NOT EXISTS stock_count_lines_one_product_idx
    ON stock_count_lines (count_id, product_id);

-- You cannot count negative stock, and the variance must be the arithmetic of the two
-- columns it claims to compare. `variance` stays stored (the paper prints it), but it is
-- stored AS the difference — not as a third number a client may invent.
ALTER TABLE stock_count_lines DROP CONSTRAINT IF EXISTS stock_count_lines_counted_not_negative;
ALTER TABLE stock_count_lines ADD CONSTRAINT stock_count_lines_counted_not_negative
    CHECK (counted_qty IS NULL OR counted_qty >= 0);
ALTER TABLE stock_count_lines DROP CONSTRAINT IF EXISTS stock_count_lines_variance_is_the_difference;
ALTER TABLE stock_count_lines ADD CONSTRAINT stock_count_lines_variance_is_the_difference
    CHECK (variance IS NOT DISTINCT FROM (counted_qty - expected_qty));

-- The list page orders (started_at DESC, id DESC) at one branch; without this the
-- planner reads every count the chain has done and sorts them.
CREATE INDEX IF NOT EXISTS stock_counts_branch_started_idx
    ON stock_counts (branch_id, started_at DESC, id DESC);
