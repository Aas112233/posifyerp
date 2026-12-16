-- ===========================================================================
-- 0019 — Production orders: a finished good, the raw materials it consumes, and
--        the wastage between them
--
-- WHY NEW TABLES AND NOT product_batches
--
--   `product_batches` (0001) records one batch of one product: a label, a size, an expiry. A production run
--   is not one number — it is one output and a list of inputs, and the whole point of the document is the
--   relationship between them (this much of these, to make that much of that, with this much wasted). A
--   header/lines pair is the only shape that can hold that, and the schema already has the precedent twice
--   over: `stock_adjustments`/`stock_adjustment_lines` and `stock_counts`/`stock_count_lines`. This follows
--   the first one, including the `pending → approved | declined` queue, because approval is what makes the
--   stock posting safe rather than speculative.
--
-- WHY production_state IS ITS OWN TYPE RATHER THAN adjustment_state
--
--   Same three useful values, different word. Sharing the type would mean an order could hold a value that
--   only exists in the adjustment's state machine, and every read of either would have to know which table
--   it was looking at to trust the word. The enum lists only the states this module can actually reach —
--   `draft` is deliberately absent, since an order that has not been filed is a dialog nobody saved rather
--   than a row the queue has to explain.
--
-- WHY THE OUTPUT QUANTITY HAS NO COST
--
--   There is no cost column anywhere near this document, and none is added: `stock_levels` has one, the
--   valuation basis is unresolved (`products.cost` per base unit vs `product_units.cost_price` per pack — see
--   docs/inventory-warehouses.md), and costing a finished good from its ingredients is an accounting policy
--   the shop has to choose before the software starts reporting numbers derived from it. Stock quantities
--   move here; value moves in the ledger, when task #22 decides how.
--
-- WHY gross_quantity IS A GENERATED COLUMN
--
--   The one arithmetic decision in this module. `quantity` is what the goods should absorb, `wastage_percent`
--   is the loss on that material, and `gross_quantity` is what leaves the shelf — so all three must agree,
--   forever, including for rows written by a future import or a recipe feature. A generated column cannot be
--   written to at all (Postgres refuses the INSERT), which is a stronger guarantee than any amount of
--   validation in a service: the ledger's number and the paper's number are the same stored cell.
--   Rounding to 3 decimals is `numeric(14,3)`'s own precision, the same argument `toBaseQuantity` makes.
--
-- WHY THE UNIQUE ON (order_id, product_id)
--
--   Two lines for one material would each be checked against the same starting shelf, which is precisely the
--   race `services/stock.ts` documents for adjustments. The contract refuses it with a field-level 422; this
--   is the guard for everything else that writes the table.
-- ===========================================================================

CREATE TYPE production_state AS ENUM ('pending', 'approved', 'declined');

CREATE TABLE production_orders (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    branch_id       uuid NOT NULL REFERENCES branches (id),
    reference       text NOT NULL UNIQUE,
    -- The finished good. `raw_material = false` is a hint in the picker, not a constraint here: shops make
    -- intermediate goods that are neither sold nor bought, and a flag would refuse them.
    product_id      uuid NOT NULL REFERENCES products (id),
    quantity        numeric(14,3) NOT NULL,
    produced_on     date NOT NULL DEFAULT CURRENT_DATE,
    note            text,
    state           production_state NOT NULL DEFAULT 'pending',
    staff_id        uuid REFERENCES staff (id),
    approved_by     uuid REFERENCES staff (id),
    created_at      timestamptz NOT NULL DEFAULT now(),
    backdated_by    uuid REFERENCES staff (id),
    backdate_reason text,
    -- Kept separate from `note`, which is the raiser's own sentence. Appending the refusal to it would
    -- rewrite what the operator wrote, and the two answers would then share a column.
    decline_reason  text,
    CONSTRAINT production_orders_quantity_positive CHECK (quantity > 0)
);

CREATE TABLE production_order_lines (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id         uuid NOT NULL REFERENCES production_orders (id) ON DELETE CASCADE,
    product_id       uuid NOT NULL REFERENCES products (id),
    quantity         numeric(14,3) NOT NULL,
    wastage_percent  numeric(5,2) NOT NULL DEFAULT 0,
    gross_quantity   numeric(14,3) GENERATED ALWAYS AS
                         (round(quantity * (1 + wastage_percent / 100), 3)) STORED,
    CONSTRAINT production_order_lines_quantity_positive CHECK (quantity > 0),
    CONSTRAINT production_order_lines_wastage_is_a_percentage
        CHECK (wastage_percent >= 0 AND wastage_percent <= 100),
    CONSTRAINT production_order_lines_one_per_product UNIQUE (order_id, product_id)
);

-- The queue's own read: this branch's orders, newest first. The unique on the lines covers their read
-- (by order_id), so the lines table needs no index of its own.
CREATE INDEX production_orders_branch_produced_idx
    ON production_orders (branch_id, produced_on DESC, id DESC);
