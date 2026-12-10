-- ===========================================================================
-- 0006 — Indexes for the paths the server now actually walks
--
-- WHY NOW, AND WHY ONLY THESE THREE
--   0001 was a design that nothing had ever queried. `sale_items` reached this point
--   with a primary key and nothing else, so every read of one receipt's lines, every
--   void (which restores stock line by line), and the per-product sales report that
--   AGENTS.md itself names as "2.5M lines with nothing to walk" scanned the table.
--   It is worse than a slow read: `sale_items_sale_id_fkey ... ON DELETE CASCADE`
--   has no index behind it either, so deleting one document re-reads every line the
--   shop has ever written. Same story for `sale_payments`, whose tenders are read by
--   sale_id on every receipt print, every reconciliation and every void.
--
--   The rule applied here is NOT "index every foreign key". It is "index a read that
--   exists today". Three line tables are still bare on purpose —
--   `goods_receipt_lines`, `journal_lines`, `stock_count_lines` — because their
--   server-side paths do not exist yet. An index is a permanent write tax on a table
--   that will hold millions of rows, and paying it for a query nobody can run yet is
--   how a till gets slower so that a report might one day be faster. Each of those
--   adds its own index in the change that adds its own read.
--
--   Deliberately NOT added here: an index on `stock_movements.reference`. Tracing a
--   receipt to the shelf movements it caused is a real audit question, but
--   `stock_movements` is the hottest table in the building (5–10M rows expected) and
--   today nothing answers that question in a request path. When the trace screen is
--   built, this is the index to add — the decision is recorded rather than forgotten.
--
--   `stock_levels` needs nothing: its primary key IS (product_id, branch_id), which is
--   exactly the shape the stock reserve in the sale statement seeks.
-- ===========================================================================

BEGIN;

-- One receipt's lines: the printer, the void's per-line restore, and the cascade.
CREATE INDEX IF NOT EXISTS sale_items_sale_id_idx
    ON sale_items (sale_id);

-- The per-product sales report. `sale_id` is carried in the index so the join to
-- `sales` for the date filter can be answered without visiting the heap per row.
CREATE INDEX IF NOT EXISTS sale_items_product_sale_idx
    ON sale_items (product_id, sale_id);

-- One receipt's tenders: how much cash, card, transfer — what a void must give back.
CREATE INDEX IF NOT EXISTS sale_payments_sale_id_idx
    ON sale_payments (sale_id);

COMMENT ON INDEX sale_items_sale_id_idx IS
    'Receipt detail, void reversal and the ON DELETE CASCADE from sales. Without it every line of every sale is read to find one receipt.';

COMMENT ON INDEX sale_items_product_sale_idx IS
    'Per-product sales reporting over the line table (expected ~2.5M rows). sale_id is included so the join to sales for a date filter needs no heap fetch.';

COMMENT ON INDEX sale_payments_sale_id_idx IS
    'Tenders of one receipt: the drawer reconciliation, the receipt paper, and the void working out what goes back.';

COMMIT;
