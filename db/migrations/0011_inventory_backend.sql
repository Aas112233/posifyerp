-- 0011: the inventory backend's own numbering and access paths.
--
-- WHY A NUMBERING TABLE AND NOT A COUNT
--   `stock_adjustments.reference`, `stock_transfers.reference` and
--   `stock_counts.reference` are all UNIQUE, and every screen shows the number on
--   the paper. `SELECT max(number) + 1` is the classic duplicate: two operators
--   saving in the same second read the same maximum and one of them loses to the
--   unique index — after the stock has already moved. `next_receipt_number` solved
--   this for the till in the baseline; this is the same mechanism for the three
--   inventory documents, which previously had no server-side number at all
--   (the browser invented one from a localStorage counter).
--
-- WHY ONE TABLE AND NOT THREE SEQUENCES
--   A sequence is fast but cannot be rolled back and does not tell you what the
--   number belongs to. A single row per (kind, year) is locked by the UPDATE
--   itself, so two documents never share a number, and `document_sequences` is
--   also where a future "reset numbering each year" is decided in one place.
--   The year is part of the key because the paper format is ADJ-2026-0001 and a
--   shop that has traded for two years must not see the counter start at 1 again
--   without the year changing with it.

BEGIN;

CREATE TABLE IF NOT EXISTS document_sequences (
    -- '<PREFIX>:<year>', e.g. 'ADJ:2026'. The prefix is the document family the
    -- settings screen already names; the year keeps the number on the paper
    -- unambiguous across a January.
    kind        text PRIMARY KEY,
    next_number bigint NOT NULL DEFAULT 1 CHECK (next_number > 0),
    updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Atomic allocation. `UPDATE … RETURNING` takes a row lock, so two operators
-- saving at the same instant get 2201 and 2202 and never the same number.
-- The INSERT branch covers the first document of a family in a new year without
-- a seed row per year, and returns 1 for it (`2 - 1`), matching the UPDATE
-- branch's `next_number - 1` (the number handed out is the one before the bump).
CREATE OR REPLACE FUNCTION next_document_number(p_kind text)
RETURNS bigint AS $$
    INSERT INTO document_sequences (kind, next_number)
    VALUES (p_kind, 2)
    ON CONFLICT (kind) DO UPDATE
       SET next_number = document_sequences.next_number + 1,
           updated_at  = now()
    RETURNING next_number - 1;
$$ LANGUAGE sql;

-- ---------------------------------------------------------------------------
-- Access paths for the reads this module adds
-- ---------------------------------------------------------------------------
-- The stock screen lists one branch at a time. `stock_levels` is keyed
-- (product_id, branch_id), so a branch-first list would read the whole table and
-- sort; this index makes it a range scan in the order the page is built.
CREATE INDEX IF NOT EXISTS stock_levels_branch_idx
    ON stock_levels (branch_id, product_id);

-- The movement ledger is a keyset page ordered (occurred_at DESC, id DESC). The
-- baseline's index is (branch_id, occurred_at) ascending with no id, so the
-- planner can find the range but still has to sort the ties — and two movements
-- written in the same millisecond by one transfer are exactly the case that
-- duplicates or skips a row across a page boundary. The id is in the index so the
-- composite comparison is answered by the index itself.
CREATE INDEX IF NOT EXISTS stock_movements_branch_occurred_id_idx
    ON stock_movements (branch_id, occurred_at DESC, id DESC);

-- Adjustments list: newest first, per branch, keyset on (created_at, id).
-- 0002 indexed (branch_id, adjusted_on), which is the business date and the wrong
-- order for this page: a backdated document keyed today must appear at the top,
-- where the operator who just saved it expects to see it.
CREATE INDEX IF NOT EXISTS stock_adjustments_branch_created_idx
    ON stock_adjustments (branch_id, created_at DESC, id DESC);

-- Lines are read per header and deleted by cascade. Postgres does not index a
-- foreign key, so without this the cascade on a header delete is a full scan of
-- the line table.
CREATE INDEX IF NOT EXISTS stock_adjustment_lines_adjustment_idx
    ON stock_adjustment_lines (adjustment_id);

-- A transfer touches TWO branches, so the list is `from = mine OR to = mine`.
-- Two indexes let the planner BitmapOr them instead of scanning every transfer
-- the chain has ever made.
CREATE INDEX IF NOT EXISTS stock_transfers_from_created_idx
    ON stock_transfers (from_branch_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS stock_transfers_to_created_idx
    ON stock_transfers (to_branch_id, created_at DESC, id DESC);

-- Counts: the count sheet is listed per branch, newest first.
CREATE INDEX IF NOT EXISTS stock_counts_branch_started_idx
    ON stock_counts (branch_id, started_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS stock_count_lines_count_idx
    ON stock_count_lines (count_id);

COMMIT;
