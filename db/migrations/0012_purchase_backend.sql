-- 0012: the purchasing backend's own schema.
--
-- The tables this module writes have existed since 0001 and had never been written to by a
-- server path. That combination hides three classes of defect that only a real write finds,
-- and this file fixes all three plus the gaps the new endpoints expose.
--
-- 1. `purchase_invoice_lines` IS PARTITIONED AND HAS NO PARTITION
--    0001 declared it `PARTITION BY RANGE (issued_at)` and, unlike `print_documents`, never
--    created a child. Every INSERT into it therefore fails with "no partition of relation
--    ... in which to insert" — including the cascade from a perfectly valid invoice header.
--    Monthly partitions are kept because retention is a partition drop, not a DELETE
--    (AGENTS.md → Scale rules). A DEFAULT partition is attached as well, and the reason is
--    concrete: the runtime role cannot run DDL (`db/README.md` → two roles), so the
--    application cannot create next December's partition for itself. Without a default, the
--    first delivery dated past the pre-created window is a refused goods-in at 07:50 with a
--    supplier's vehicle waiting; with it, the row lands, the figure is right, and moving it
--    into a monthly partition is maintenance rather than an outage.
--
-- 2. ONE PAYABLE, NOT TWO
--    `purchase_invoices` carried `paid`, `status` and `due_at`, and `supplier_bills` carried
--    `paid`, `status` and `due_on` for the same money. Both tables have the same purpose in
--    this shop — the supplier's invoice IS the bill — so keeping both columns means a payables
--    report is right only if every writer remembers to update two rows. The payable now lives
--    once, in `supplier_bills`, joined to its invoice by a unique key. The duplicate columns are
--    dropped while the tables are empty; a later migration that drops them from a database with
--    years of invoices would be an unanswerable question about which figure was true.
--    `supplier_bills.status` then becomes a GENERATED column: `open` / `part_paid` / `paid` are
--    a read of `paid` against `total`, and a stored copy of them is a fact with two owners. It
--    also means the enum's `overdue` value is never written by anything — a bill does not
--    become overdue when someone edits it, it becomes overdue when the clock passes `due_on`,
--    so overdue-ness is derived at read time in `v_payables_aging`. The value stays in the type
--    (deleting an enum value cannot run inside this migration's transaction) and is unused.
--
-- 3. A DOCUMENT THAT CAN BE RETRIED MUST SAY SO
--    `sales.idempotency_key` is the permanent business stamp, and it is deliberately not the
--    same thing as the replay claim in `idempotency_keys`: the claim expires, the document does
--    not. A purchase order, an invoice, a payment and a return are all retried by a client whose
--    response was lost, and a second invoice is stock that arrived twice and a payable the shop
--    does not owe.
--
-- The rest is access paths (every one behind a read this module actually performs) and the
-- two invariants the money path rests on: the invoice total is the arithmetic, and a supplier's
-- materialised balance can be reconciled against its documents by a view.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Partitions for the invoice lines
-- ---------------------------------------------------------------------------

DO $$
DECLARE
    first_month date := date_trunc('month', now())::date;
    months_ahead int;
    from_on     date;
    to_on       date;
BEGIN
    -- 24 months ahead of the run. A shop that installs this in December and receives an
    -- invoice dated in November (late paperwork is a Tuesday, not an exception) also needs
    -- the partitions BEHIND the current month, which is what the DEFAULT partition below
    -- is for: it makes a window that is too short a maintenance task rather than a refusal.
    FOR months_ahead IN 0..23 LOOP
        from_on := (first_month + make_interval(months => months_ahead))::date;
        to_on   := (first_month + make_interval(months => months_ahead + 1))::date;
        EXECUTE format(
            'CREATE TABLE IF NOT EXISTS purchase_invoice_lines_%s PARTITION OF purchase_invoice_lines FOR VALUES FROM (%L) TO (%L)',
            to_char(from_on, 'YYYY_MM'), from_on::text, to_on::text
        );
    END LOOP;
END
$$;

CREATE TABLE IF NOT EXISTS purchase_invoice_lines_default
    PARTITION OF purchase_invoice_lines DEFAULT;

-- ---------------------------------------------------------------------------
-- 2. Suppliers: what a supplier is, and one payable figure instead of two
-- ---------------------------------------------------------------------------

ALTER TABLE suppliers
    ADD COLUMN IF NOT EXISTS code        text,
    ADD COLUMN IF NOT EXISTS address     text,
    ADD COLUMN IF NOT EXISTS tax_number  text,
    ADD COLUMN IF NOT EXISTS contact_name text,
    ADD COLUMN IF NOT EXISTS notes       text,
    ADD COLUMN IF NOT EXISTS terms_days  integer NOT NULL DEFAULT 0 CHECK (terms_days BETWEEN 0 AND 365),
    ADD COLUMN IF NOT EXISTS active      boolean NOT NULL DEFAULT true;

COMMENT ON COLUMN suppliers.terms_days IS 'Payment terms applied to a bill this supplier sends when the paperwork says no due date. A supplier-level default, not a chain-wide one: two suppliers on the same paper rarely invoice on the same terms.';

-- A balance that goes negative is a credit the shop holds from a purchase return, and the
-- change that introduces bank/cash accounts pays it out. It is stated rather than left to be
-- discovered by somebody reading a payables figure with the wrong sign.
COMMENT ON COLUMN suppliers.balance IS 'What the shop owes this supplier, materialised. Written only by the transaction that writes the bill, the payment or the credit note that moves it, and reconciled by v_supplier_balance_drift. Negative means the supplier owes the shop credit.';

-- `overdue_balance` was the same materialisation done wrong: nothing writes it, because a bill
-- crosses into overdue when the date passes rather than when a row is written. A figure that is
-- only ever stale is a figure that must not exist while a derived one can be read.
ALTER TABLE suppliers DROP COLUMN IF EXISTS overdue_balance;

-- Suppliers are a small master and every screen that lists them orders them by name, so two
-- rows whose names differ only by case are indistinguishable to the person choosing between
-- them. Matched on the lowercased name, the way tills are named.
CREATE UNIQUE INDEX IF NOT EXISTS suppliers_name_key ON suppliers (lower(name));
CREATE INDEX IF NOT EXISTS suppliers_name_idx ON suppliers (name);

-- ---------------------------------------------------------------------------
-- 3. Purchase orders
-- ---------------------------------------------------------------------------

ALTER TABLE purchase_orders
    ADD COLUMN IF NOT EXISTS notes          text,
    ADD COLUMN IF NOT EXISTS sent_at        timestamptz,
    ADD COLUMN IF NOT EXISTS sent_by        uuid REFERENCES staff(id),
    ADD COLUMN IF NOT EXISTS cancelled_at   timestamptz,
    ADD COLUMN IF NOT EXISTS cancelled_by   uuid REFERENCES staff(id),
    ADD COLUMN IF NOT EXISTS cancel_reason  text,
    ADD COLUMN IF NOT EXISTS closed_at      timestamptz,
    ADD COLUMN IF NOT EXISTS idempotency_key text;

COMMENT ON COLUMN purchase_orders.status IS 'draft → sent → (partially_received | received), or cancelled. A purchase order moves no stock: the goods arrive on the purchase invoice, and this column records where the ORDER is, not whether the shelf has the goods (AGENTS.md). partially_received and received are derived from the ordered and invoiced quantities on the lines, in one guarded UPDATE, by the invoice that caused them.';
COMMENT ON COLUMN purchase_orders.closed_at IS 'Stopped short of full delivery on purpose: the remainder is not coming. Set by the close endpoint, and the reason for it goes in the audit row.';
COMMENT ON COLUMN purchase_orders.idempotency_key IS 'The business stamp, not the replay claim. A retried save must not become two orders with two numbers on two pieces of paper.';

-- A cancellation without a name and a reason is indistinguishable from a mistake, and AGENTS.md
-- refuses exactly that for anything that can move money. The order keeps its number either way.
ALTER TABLE purchase_orders
    DROP CONSTRAINT IF EXISTS purchase_orders_cancellation_is_attributed,
    ADD CONSTRAINT purchase_orders_cancellation_is_attributed
        CHECK (cancelled_at IS NULL OR (cancelled_by IS NOT NULL AND cancel_reason IS NOT NULL AND cancel_reason <> ''));

ALTER TABLE purchase_orders
    DROP CONSTRAINT IF EXISTS purchase_orders_dates_are_ordered,
    ADD CONSTRAINT purchase_orders_dates_are_ordered
        CHECK (expected_on IS NULL OR ordered_on IS NULL OR expected_on >= ordered_on);

ALTER TABLE purchase_orders
    DROP CONSTRAINT IF EXISTS purchase_orders_total_is_not_negative,
    ADD CONSTRAINT purchase_orders_total_is_not_negative CHECK (total >= 0);

CREATE UNIQUE INDEX IF NOT EXISTS purchase_orders_idempotency_key
    ON purchase_orders (idempotency_key) WHERE idempotency_key IS NOT NULL;

-- The list page is one branch, newest first, keyset on (created_at, id) — the same composite
-- the movement ledger needed in 0011, because `max(created_at)` without the id cannot break a
-- tie and a tie is exactly what one transaction writing two documents produces.
CREATE INDEX IF NOT EXISTS purchase_orders_branch_created_idx
    ON purchase_orders (branch_id, created_at DESC, id DESC);

-- The order list opens on a status tab. Without the status in the index the tab is a filter
-- applied after the branch's whole order history has been walked.
CREATE INDEX IF NOT EXISTS purchase_orders_branch_status_created_idx
    ON purchase_orders (branch_id, status, created_at DESC, id DESC);

-- What a supplier still owes us to deliver, and the reorder screen's "draft purchase orders"
-- button reads open orders per supplier.
CREATE INDEX IF NOT EXISTS purchase_orders_supplier_open_idx
    ON purchase_orders (supplier_id, status, created_at DESC);

-- Lines are read per header and deleted by cascade.
CREATE INDEX IF NOT EXISTS purchase_order_lines_po_idx
    ON purchase_order_lines (po_id);

ALTER TABLE purchase_order_lines
    DROP CONSTRAINT IF EXISTS purchase_order_lines_quantity_is_positive,
    ADD CONSTRAINT purchase_order_lines_quantity_is_positive CHECK (quantity > 0);

ALTER TABLE purchase_order_lines
    DROP CONSTRAINT IF EXISTS purchase_order_lines_unit_cost_is_not_negative,
    ADD CONSTRAINT purchase_order_lines_unit_cost_is_not_negative CHECK (unit_cost >= 0);

-- How much of this line has already been invoiced, in BASE units. This is the one place that
-- answers "is the order complete", which is why it is a column on the line rather than a SUM
-- over invoices: a SUM across a partitioned line table per order row, per page of orders, is the
-- kind of read that is fine at forty rows and never comes back.
ALTER TABLE purchase_order_lines
    ADD COLUMN IF NOT EXISTS invoiced_base numeric(14, 3) NOT NULL DEFAULT 0 CHECK (invoiced_base >= 0);

COMMENT ON COLUMN purchase_order_lines.invoiced_base IS 'Base units of this line covered by purchase invoices so far. It can exceed quantity_base: the supplier''s invoice is what arrived, and under-delivery and over-delivery are both facts to record rather than refuse.';

-- ---------------------------------------------------------------------------
-- 4. Purchase invoices — the goods receipt and the payable in one document
-- ---------------------------------------------------------------------------

-- The duplicated payable columns (see the header note). Nothing has ever read them.
ALTER TABLE purchase_invoices
    DROP COLUMN IF EXISTS paid,
    DROP COLUMN IF EXISTS status,
    DROP COLUMN IF EXISTS due_at;

ALTER TABLE purchase_invoices
    ADD COLUMN IF NOT EXISTS po_id           uuid REFERENCES purchase_orders(id),
    ADD COLUMN IF NOT EXISTS created_by      uuid REFERENCES staff(id),
    ADD COLUMN IF NOT EXISTS created_at      timestamptz NOT NULL DEFAULT now(),
    ADD COLUMN IF NOT EXISTS backdated_by    uuid REFERENCES staff(id),
    ADD COLUMN IF NOT EXISTS backdate_reason text,
    ADD COLUMN IF NOT EXISTS idempotency_key text;

COMMENT ON COLUMN purchase_invoices.stock_posted IS 'The record that the goods went on the shelf, and the guard that makes a retry a no-op. It is set in the same statement that posts the stock, so it cannot claim delivery without movement or movement without delivery.';

-- A money document has to have a branch. It was nullable from a time before any server wrote
-- one; leaving it nullable would let a payable exist that no branch's stock or report can claim.
-- Guarded, because an existing NULL would make the migration fail rather than tell us.
UPDATE purchase_invoices SET branch_id = (SELECT id FROM branches ORDER BY created_at LIMIT 1)
 WHERE branch_id IS NULL;
ALTER TABLE purchase_invoices ALTER COLUMN branch_id SET NOT NULL;

-- Money adds up or the invoice does not exist. The API derives these figures from the line
-- detail and has no path that could produce a total that disagrees with its own lines; the
-- constraint is what keeps a future writer, or a hand-edged row, from being the exception.
ALTER TABLE purchase_invoices
    DROP CONSTRAINT IF EXISTS purchase_invoices_total_is_the_arithmetic,
    ADD CONSTRAINT purchase_invoices_total_is_the_arithmetic
        CHECK (total = round(subtotal - discount + tax + freight, 2));

ALTER TABLE purchase_invoices
    DROP CONSTRAINT IF EXISTS purchase_invoices_parts_are_not_negative,
    ADD CONSTRAINT purchase_invoices_parts_are_not_negative
        CHECK (subtotal >= 0 AND discount >= 0 AND tax >= 0 AND freight >= 0);

CREATE UNIQUE INDEX IF NOT EXISTS purchase_invoices_idempotency_key
    ON purchase_invoices (idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS purchase_invoices_branch_created_idx
    ON purchase_invoices (branch_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS purchase_invoices_supplier_created_idx
    ON purchase_invoices (supplier_id, created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS purchase_invoices_po_idx
    ON purchase_invoices (po_id) WHERE po_id IS NOT NULL;

ALTER TABLE purchase_invoice_lines
    ADD COLUMN IF NOT EXISTS po_line_id uuid REFERENCES purchase_order_lines(id);

ALTER TABLE purchase_invoice_lines
    DROP CONSTRAINT IF EXISTS purchase_invoice_lines_quantity_is_positive,
    ADD CONSTRAINT purchase_invoice_lines_quantity_is_positive CHECK (quantity > 0);

ALTER TABLE purchase_invoice_lines
    DROP CONSTRAINT IF EXISTS purchase_invoice_lines_unit_cost_is_not_negative,
    ADD CONSTRAINT purchase_invoice_lines_unit_cost_is_not_negative CHECK (unit_cost >= 0);

-- The cascade and the per-invoice line read both walk this. `purchase_history_idx` is keyed on
-- the product, which is the other question (what did this cost last time), not this one.
CREATE INDEX IF NOT EXISTS purchase_invoice_lines_invoice_idx
    ON purchase_invoice_lines (invoice_id);

-- ---------------------------------------------------------------------------
-- 5. Supplier bills: the payable
-- ---------------------------------------------------------------------------

ALTER TABLE supplier_bills
    ADD COLUMN IF NOT EXISTS invoice_id uuid UNIQUE REFERENCES purchase_invoices(id) ON DELETE RESTRICT;

COMMENT ON COLUMN supplier_bills.invoice_id IS 'The invoice this payable came from, when it came from one. UNIQUE, because an invoice cannot be owed twice; NULL for a credit raised without an invoice, which the returns path does not do today.';

COMMENT ON COLUMN supplier_bills.bill_no IS 'The invoice number, for a payable that came from an invoice: one document on paper, one number on it. The payables screen and the invoices screen therefore name the same thing the same way, and there is no second sequence to keep in step with the first.';

-- A payable carries no branch, no creator and no note of its own, because all three are the
-- invoice's, and the invoice is one join away. Duplicating them here is how a payables report
-- ends up disagreeing with the document behind it.

ALTER TABLE supplier_bills
    DROP CONSTRAINT IF EXISTS supplier_bills_total_is_owed_money,
    ADD CONSTRAINT supplier_bills_total_is_owed_money CHECK (total > 0);

-- Over-paying a supplier is a decision for the change that can ask for it. Refusing it here is
-- what makes `paid = total` mean "settled" in the generated status below.
ALTER TABLE supplier_bills
    DROP CONSTRAINT IF EXISTS supplier_bills_cannot_owe_more_than_billed,
    ADD CONSTRAINT supplier_bills_cannot_owe_more_than_billed CHECK (paid >= 0 AND paid <= total);

-- Derived, not stored. See the header note: two owners of one fact.
ALTER TABLE supplier_bills DROP COLUMN IF EXISTS status;
ALTER TABLE supplier_bills
    ADD COLUMN status bill_status GENERATED ALWAYS AS (
        CASE WHEN paid = 0 THEN 'open'::bill_status
             WHEN paid < total THEN 'part_paid'::bill_status
             ELSE 'paid'::bill_status END
    ) STORED;

CREATE INDEX IF NOT EXISTS supplier_bills_supplier_open_idx
    ON supplier_bills (supplier_id, paid, due_on) WHERE paid < total;

CREATE INDEX IF NOT EXISTS supplier_bills_overdue_idx
    ON supplier_bills (due_on) WHERE paid < total;

CREATE INDEX IF NOT EXISTS supplier_bills_po_idx
    ON supplier_bills (po_id) WHERE po_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 6. Supplier payments
-- ---------------------------------------------------------------------------

ALTER TABLE supplier_payments
    ADD COLUMN IF NOT EXISTS reference  text,
    ADD COLUMN IF NOT EXISTS created_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE supplier_payments
    DROP CONSTRAINT IF EXISTS supplier_payments_amount_is_positive,
    ADD CONSTRAINT supplier_payments_amount_is_positive CHECK (amount > 0);

-- A payment OUT cannot be a customer's stored value or a gift card: `gift_cards` and
-- `customers` hold money the shop owes a customer, and neither is a source of funds for paying a
-- supplier. `store_credit` has no balance in the schema at all (db/README.md → known gaps). The
-- database says it so the endpoint cannot forget to.
ALTER TABLE supplier_payments
    DROP CONSTRAINT IF EXISTS supplier_payments_method_is_money_out,
    ADD CONSTRAINT supplier_payments_method_is_money_out
        CHECK (method NOT IN ('gift_card', 'store_credit'));

CREATE INDEX IF NOT EXISTS supplier_payments_bill_idx
    ON supplier_payments (bill_id, paid_on DESC, id DESC);

-- ---------------------------------------------------------------------------
-- 7. Purchase returns
-- ---------------------------------------------------------------------------

ALTER TABLE purchase_returns
    ADD COLUMN IF NOT EXISTS invoice_id      uuid REFERENCES purchase_invoices(id),
    ADD COLUMN IF NOT EXISTS idempotency_key text;

COMMENT ON COLUMN purchase_returns.invoice_id IS 'The invoice the goods came back from, when they came back from one. Returning against a named delivery is what makes "you cannot send back more than arrived" checkable; returning without one is a correction of the shelf and is refused by the endpoint, not by a constraint, because a return raised from a phone call is a real shop event with no paper behind it.';

-- The return has no branch column, deliberately: `purchase_return_lines.branch_id` already says
-- which shelf each line came off, and a header copy of it would be a second answer to that
-- question. Branch scoping of the list is an EXISTS over the lines, served by the
-- `purchase_return_lines_branch_idx` the baseline already has.

ALTER TABLE purchase_returns DROP CONSTRAINT IF EXISTS purchase_returns_amount_check;
ALTER TABLE purchase_returns DROP CONSTRAINT IF EXISTS purchase_returns_amount_is_positive;
ALTER TABLE purchase_returns
    ADD CONSTRAINT purchase_returns_amount_is_positive CHECK (amount > 0);

ALTER TABLE purchase_returns
    DROP CONSTRAINT IF EXISTS purchase_returns_cancellation_is_attributed,
    ADD CONSTRAINT purchase_returns_cancellation_is_attributed
        CHECK (reason IS NULL OR reason <> '');

CREATE UNIQUE INDEX IF NOT EXISTS purchase_returns_idempotency_key
    ON purchase_returns (idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS purchase_returns_created_idx
    ON purchase_returns (created_at DESC, id DESC);

CREATE INDEX IF NOT EXISTS purchase_returns_invoice_idx
    ON purchase_returns (invoice_id) WHERE invoice_id IS NOT NULL;

-- Lines are read per header and deleted by cascade. `purchase_return_lines` already enforces one
-- line per product per branch, which is the same rule the adjustment contract states in words.
CREATE INDEX IF NOT EXISTS purchase_return_lines_return_idx
    ON purchase_return_lines (return_id);

-- ---------------------------------------------------------------------------
-- 8. Goods receipts
-- ---------------------------------------------------------------------------
-- This shop takes delivery on the invoice (AGENTS.md), so `goods_receipts` is not written by
-- this module. It is not dropped either: `purchase_returns.goods_receipt_id` points at it, and a
-- shop that later separates the delivery note from the invoice will want it. The index below is
-- the only change, so the trace from a PO to the paper that proves delivery is not a scan.
CREATE INDEX IF NOT EXISTS goods_receipts_po_idx
    ON goods_receipts (po_id) WHERE po_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS goods_receipt_lines_receipt_idx
    ON goods_receipt_lines (receipt_id);

-- ---------------------------------------------------------------------------
-- 9. What a supplier supplies
-- ---------------------------------------------------------------------------
-- The picker's "only what this supplier sells" filter, and the delete guard's honest count.
-- Empty today; the write path is the invoice and the PO line, which both name a supplier and a
-- product in the same row, so this table is maintained from those rather than typed by hand.
CREATE INDEX IF NOT EXISTS supplier_products_product_idx
    ON supplier_products (product_id);

-- ---------------------------------------------------------------------------
-- 10. The grant this module needs, and the reconciliation views
-- ---------------------------------------------------------------------------
-- `purchasing.view`, `purchasing.receive` and `purchasing.pay` already existed and describe the
-- money and the stock. Nothing in the catalogue described raising or editing an ORDER, so PO
-- writes would have had to borrow `purchasing.receive` — which would mean that anyone allowed to
-- draft an order is also allowed to post stock and create a payable.
INSERT INTO permissions (id, label) VALUES
    ('purchasing.manage', 'Raise, edit and cancel purchase orders')
ON CONFLICT (id) DO NOTHING;

-- The derived-vs-stored check AGENTS.md requires for every materialised balance: a row appears
-- only when `suppliers.balance` has drifted from the documents that move it. Bills are what the
-- shop owes; a payment settles one; a return is a credit the supplier owes back.
CREATE OR REPLACE VIEW v_supplier_balance_drift AS
SELECT s.id                                  AS supplier_id,
       s.name,
       s.balance                             AS stored_balance,
       COALESCE(b.owed, 0) - COALESCE(r.credit, 0) AS ledger_balance,
       s.balance - (COALESCE(b.owed, 0) - COALESCE(r.credit, 0)) AS drift
  FROM suppliers s
  LEFT JOIN (
        SELECT sb.supplier_id, sum(sb.total - sb.paid) AS owed
          FROM supplier_bills sb
         GROUP BY sb.supplier_id
       ) b ON b.supplier_id = s.id
  LEFT JOIN (
        SELECT pr.supplier_id, sum(pr.amount) AS credit
          FROM purchase_returns pr
         GROUP BY pr.supplier_id
       ) r ON r.supplier_id = s.id
 WHERE s.balance IS DISTINCT FROM COALESCE(b.owed, 0) - COALESCE(r.credit, 0);

COMMENT ON VIEW v_supplier_balance_drift IS 'Rows only when a supplier''s stored payable disagrees with its bills, payments and credit notes. Empty is the only acceptable answer; a row means a write path moved one side and not the other.';

-- What is owed and for how long it has been owed. The buckets are computed against the clock at
-- read time, which is the whole reason `suppliers.overdue_balance` was dropped: the moment a
-- stored overdue figure is possible is the moment it stops being true.
CREATE OR REPLACE VIEW v_payables_aging AS
SELECT sb.id                                 AS bill_id,
       sb.bill_no,
       sb.supplier_id,
       s.name                                AS supplier_name,
       sb.total,
       sb.paid,
       sb.total - sb.paid                    AS outstanding,
       sb.billed_on,
       sb.due_on,
       GREATEST(0, (CURRENT_DATE - sb.due_on))::integer AS days_overdue,
       CASE
           WHEN sb.total - sb.paid <= 0 THEN 'none'::text
           WHEN sb.due_on IS NULL OR sb.due_on >= CURRENT_DATE THEN 'current'::text
           WHEN sb.due_on >= CURRENT_DATE - 30 THEN '1_30'::text
           WHEN sb.due_on >= CURRENT_DATE - 60 THEN '31_60'::text
           ELSE 'over_60'::text
       END                                   AS bucket
  FROM supplier_bills sb
  JOIN suppliers s ON s.id = sb.supplier_id;

COMMENT ON VIEW v_payables_aging IS 'Aged payables per bill. The payables screen and the supplier-spend report both read this rather than re-deriving the buckets, so "past due" means one thing in the application.';

COMMIT;
