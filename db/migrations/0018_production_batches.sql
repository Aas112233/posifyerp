-- ===========================================================================
-- 0018 — product_batches gets the day it was made, and a rule on its quantity
--
-- WHY A COLUMN AND NOT A WORKAROUND
--
--   `product_batches` has carried a `quantity` and an `expires_on` since 0001 but no date for the thing
--   itself: no `created_at`, no `produced_on`. A register of batches that cannot answer "what did we make
--   this week" is a list ordered by a random uuid, and the app would answer that question by guessing from
--   `batch_no` — which is printed by whoever made the batch, so it may be `B-1`, `20261201A` or a supplier's
--   lot code. 0002 established the fix for exactly this class of omission: a dated document carries the
--   day it belongs to, named `*_on` (`expenses.spent_on`, `supplier_bills.billed_on`, and this table's own
--   `expires_on`, which that migration praised). `produced_on` is that pattern applied to the one
--   production table that exists.
--
--   The default is CURRENT_DATE rather than NULL so the column is honest about the rows already in the
--   table when a shop upgrades: there are none — the dev database counts 0 and nothing in `src/` has ever
--   written this table — so no row is being assigned a birthday it did not have.
--
-- WHY THE CHECK
--
--   `quantity numeric(14,3) DEFAULT 0 NOT NULL` accepts a batch of zero, and a zero batch is not a record
--   of something made: it is a row that will show in an expiry list and reconcile with nothing. The
--   contract refuses one too, because a contract refusal names the field; this is the guard for whatever
--   writes the table next (a CSV import, a future production document) and it costs nothing on an empty
--   table.
--
-- WHY THE INDEX
--
--   The register reads one location's batches newest-first, which is the read this migration ships. The
--   existing indexes are the primary key and `UNIQUE (product_id, branch_id, batch_no)` — neither can serve
--   `WHERE branch_id = ? ORDER BY produced_on DESC`, so the first page of a shop's batch history would sort
--   the location's whole table on every request. Same deal `db/README.md` records everywhere else in this
--   directory: the index arrives with the read that needs it.
-- ===========================================================================

ALTER TABLE product_batches
    ADD COLUMN produced_on date NOT NULL DEFAULT CURRENT_DATE;

ALTER TABLE product_batches
    ADD CONSTRAINT product_batches_quantity_positive CHECK (quantity > 0);

CREATE INDEX product_batches_branch_produced_idx
    ON product_batches (branch_id, produced_on DESC, id DESC);
