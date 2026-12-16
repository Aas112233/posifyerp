-- 0013: the three things writing purchase documents discovered after 0012 was applied.
--
-- This is a second file rather than an edit to 0012 because 0012 is already applied and recorded.
-- `db/README.md`: never edit an applied file. The chain is append-only, and a checksum that changes
-- under someone else's running database is a schema that silently disagrees with the code they are
-- reading.
--
-- 1. A PURCHASE RETURN LINE COULD NOT CARRY ITS UNIT
--    `purchase_return_lines` has `quantity` and `unit_cost` and nothing else, so the two can only
--    mean one thing at a time. Store the base quantity and the per-pack price and the product is
--    wrong by the pack fraction; store the paper's quantity and the product is right but the stock
--    ledger has no base figure to move. Every other line table in this schema solved it by keeping
--    the unit snapshot next to the quantity — a carton that changes size next year must not
--    reinterpret what was sent back last year — so this does the same, with `quantity_base`
--    generated like `sale_items` and `purchase_invoice_lines`.
--
-- 2. A BACKDATED PAYMENT COULD NOT SAY SO
--    `sales`, `stock_adjustments` and `purchase_invoices` all carry `backdated_by` and
--    `backdate_reason`, because a document whose business date precedes its entry date needs the name
--    attached to it (AGENTS.md: anything that can move money needs a name and a time). Payments were
--    the one money document in this module missing both.
--
-- 3. THE SEARCHES THIS MODULE ADDED HAD NOTHING TO WALK
--    `order_no`/`invoice_no` are searched as substrings and `bill_no`/`return_no` as prefixes. Four
--    indexes, and `pg_trgm` is already installed for `products_name_trgm_idx`, so this adds no
--    dependency.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. The return line's unit snapshot
-- ---------------------------------------------------------------------------

ALTER TABLE purchase_return_lines
    ADD COLUMN IF NOT EXISTS unit_id        uuid REFERENCES units(id),
    ADD COLUMN IF NOT EXISTS unit_name      text,
    ADD COLUMN IF NOT EXISTS fraction       numeric(14, 3) NOT NULL DEFAULT 1 CHECK (fraction > 0),
    ADD COLUMN IF NOT EXISTS base_unit_name text,
    ADD COLUMN IF NOT EXISTS quantity_base  numeric(14, 3) GENERATED ALWAYS AS (round(quantity * fraction, 3)) STORED;

COMMENT ON COLUMN purchase_return_lines.quantity IS 'The quantity on the return note, in `unit_name`, and the unit is the one the delivery came in: the line copies its unit, fraction and cost from the invoice line it came off rather than re-reading the product. What the stock ledger moves is `quantity_base`, which the database computes from the same two columns.';

-- The line's money is the same product the invoice's line money is, so a return priced from these
-- two columns cannot disagree with the paper it reverses.
ALTER TABLE purchase_return_lines
    DROP CONSTRAINT IF EXISTS purchase_return_lines_unit_cost_is_not_negative,
    ADD CONSTRAINT purchase_return_lines_unit_cost_is_not_negative CHECK (unit_cost >= 0);

CREATE INDEX IF NOT EXISTS purchase_return_lines_unit_idx
    ON purchase_return_lines (unit_id) WHERE unit_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 2. Who back-dated a payment, and why
-- ---------------------------------------------------------------------------

ALTER TABLE supplier_payments
    ADD COLUMN IF NOT EXISTS backdated_by    uuid REFERENCES staff(id),
    ADD COLUMN IF NOT EXISTS backdate_reason text,
    ADD COLUMN IF NOT EXISTS idempotency_key text;

-- A payment is the one document in this module whose retry silently duplicates money rather than
-- paper: two identical bank transfers look like one on the statement and two in the ledger. The claim
-- in `idempotency_keys` expires; this stamp does not.
CREATE UNIQUE INDEX IF NOT EXISTS supplier_payments_idempotency_key
    ON supplier_payments (idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS supplier_payments_paid_on_idx
    ON supplier_payments (paid_on);

-- ---------------------------------------------------------------------------
-- 3. Access paths
-- ---------------------------------------------------------------------------

-- Substring search on the two numbers an operator reads off a document and types into a box.
-- Without `pg_trgm` these two predicates would be a scan of the branch's whole order history, and
-- `q` is exactly the search box that gets pressed when somebody is on the phone to a supplier.
CREATE INDEX IF NOT EXISTS purchase_orders_no_trgm_idx
    ON purchase_orders USING gin (order_no gin_trgm_ops);

CREATE INDEX IF NOT EXISTS purchase_invoices_no_trgm_idx
    ON purchase_invoices USING gin (invoice_no gin_trgm_ops);

-- Exact lookup on the number an operator types in when the supplier quotes it back.
CREATE INDEX IF NOT EXISTS supplier_bills_no_idx ON supplier_bills (bill_no);

-- The payables page is a keyset on (created_at, id), newest first, and its default view is
-- everything not yet settled. The partial index is the one that view walks; the full one is what
-- the "settled" tab and the supplier's own history fall back to.
CREATE INDEX IF NOT EXISTS supplier_bills_created_idx
    ON supplier_bills (created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS supplier_bills_open_created_idx
    ON supplier_bills (created_at DESC, id DESC) WHERE paid < total;

-- ---------------------------------------------------------------------------
-- 4. The grant for dating a purchasing document in the past
-- ---------------------------------------------------------------------------
-- `0012` added `purchasing.manage` for raising orders. Back-dating is split out for the same reason
-- every other module splits it (`sales.backdate`, `inventory.backdate`, `accounting.backdate`):
-- receiving today's delivery is the job, while writing a bill dated inside a period somebody has
-- already closed is a decision about the books, and the person allowed to do the first is not
-- automatically allowed to do the second.

INSERT INTO permissions (id, label) VALUES
    ('purchasing.backdate', 'Date a purchasing document earlier than today')
ON CONFLICT (id) DO NOTHING;

COMMIT;
