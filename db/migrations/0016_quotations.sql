-- 0016: Quotations that can actually be quoted.
--
-- The baseline `quotations` table is a header with no body: a NOT NULL `total` with
-- no line rows to compute it from, and no status to stop a converted quote from being
-- converted again. A quote is paper you hand a customer — it needs the same line
-- snapshot discipline as a receipt (unit, fraction and price copied at issue, never
-- re-read from the catalogue) or its total silently changes when the catalogue does.
--
-- Nothing here moves money. A quotation is a promise; the sale it becomes is the
-- document. Conversion records WHICH sale it became and when, in one guarded UPDATE.

-- ---------------------------------------------------------------------------
-- line items, snapshot like sale_items
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS quotation_items (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    quote_id    uuid NOT NULL REFERENCES quotations(id) ON DELETE CASCADE,
    product_id  uuid NOT NULL REFERENCES products(id),
    -- The quantity ON THE PAPER, in the snapshot unit. Money is computed from it,
    -- so it is never pre-converted to base (48 × 0.833333 is not a quote price).
    quantity    numeric(14, 3) NOT NULL CHECK (quantity > 0),
    unit_id          uuid REFERENCES units(id),
    unit_name        text,
    fraction         numeric(14, 3) NOT NULL DEFAULT 1 CHECK (fraction > 0),
    base_unit_name   text,
    quantity_base    numeric(14, 3) GENERATED ALWAYS AS (round(quantity * fraction, 3)) STORED,
    -- Catalogue price AT ISSUE. A quote that re-reads the catalogue tomorrow is a
    -- quote that changes after being handed over.
    unit_price  numeric(14, 2) NOT NULL,
    discount    numeric(14, 2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
    line_total  numeric(14, 2) NOT NULL CHECK (line_total >= 0),
    -- One line per product, as in stock counts: two lines for one item invite two
    -- different promised prices for the same thing on the same paper.
    CONSTRAINT quotation_items_one_product_per_quote UNIQUE (quote_id, product_id)
);

CREATE INDEX IF NOT EXISTS quotation_items_quote_idx ON quotation_items (quote_id);

-- ---------------------------------------------------------------------------
-- the header gains what makes it a document
-- ---------------------------------------------------------------------------
ALTER TABLE quotations
    ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'open'
        CHECK (status IN ('open', 'converted', 'declined')),
    ADD COLUMN IF NOT EXISTS subtotal numeric(14, 2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
    ADD COLUMN IF NOT EXISTS discount numeric(14, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS tax numeric(14, 2) NOT NULL DEFAULT 0 CHECK (tax >= 0),
    ADD COLUMN IF NOT EXISTS vat_type_id uuid REFERENCES vat_types(id),
    ADD COLUMN IF NOT EXISTS vat_rate numeric(14, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS tax_inclusive boolean NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS note text,
    ADD COLUMN IF NOT EXISTS converted_at timestamptz,
    ADD COLUMN IF NOT EXISTS declined_reason text,
    ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

-- A converted quote names its sale; the reverse must never dangle.
CREATE INDEX IF NOT EXISTS quotations_branch_created_idx ON quotations (branch_id, created_at DESC, id DESC);

-- Quote numbers are a plain sequence: `nextval` is atomic without any row to lock,
-- uniqueness is global (the customer carries paper back to the issuing branch, which
-- the row's branch_id already records), and there is no counter row that a fresh
-- branch forgot to seed.
CREATE SEQUENCE IF NOT EXISTS quotation_number_seq;

-- Retried converts must not double-book: the client sends a key the sales path already
-- claims, and this index is the same guarantee at the quote row.
ALTER TABLE quotations
    ADD COLUMN IF NOT EXISTS idempotency_convert_key text;

CREATE UNIQUE INDEX IF NOT EXISTS quotations_convert_idempotency
    ON quotations (idempotency_convert_key)
    WHERE idempotency_convert_key IS NOT NULL;
