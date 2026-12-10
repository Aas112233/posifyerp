-- ===========================================================================
-- Posify — PostgreSQL schema
-- Frontend-only phase: this DDL defines the data models the UI consumes.
-- Apply with: psql -d posify -f db/schema.sql
-- Conventions: uuid PKs (gen_random_uuid()), timestamptz, snake_case.
-- ===========================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS citext;

-- ---------------------------------------------------------------------------
-- Enumerated types
-- ---------------------------------------------------------------------------
CREATE TYPE staff_status        AS ENUM ('active', 'inactive', 'invited');
CREATE TYPE product_status      AS ENUM ('active', 'archived');
CREATE TYPE stock_status        AS ENUM ('in_stock', 'low', 'out');            -- derived, may live in a view
CREATE TYPE sale_status         AS ENUM ('completed', 'voided', 'returned', 'part_returned', 'due');
CREATE TYPE sale_channel        AS ENUM ('in_store', 'back_office', 'kiosk');
CREATE TYPE register_status     AS ENUM ('open', 'closed');
CREATE TYPE po_status           AS ENUM ('draft', 'sent', 'partially_received', 'received', 'cancelled');
CREATE TYPE bill_status         AS ENUM ('open', 'part_paid', 'paid', 'overdue');
CREATE TYPE movement_type       AS ENUM ('sale', 'purchase', 'adjustment', 'transfer_in', 'transfer_out', 'return', 'production_in', 'production_out');
CREATE TYPE adjustment_state    AS ENUM ('draft', 'pending', 'approved', 'declined');
CREATE TYPE transfer_state      AS ENUM ('draft', 'requested', 'approved', 'shipped', 'received', 'declined');
CREATE TYPE count_state         AS ENUM ('in_progress', 'pending_approval', 'approved');
CREATE TYPE payment_method      AS ENUM ('cash', 'card', 'mobile_money', 'bank_transfer', 'store_credit', 'gift_card');
CREATE TYPE notification_kind   AS ENUM ('approval', 'stock', 'system', 'sale');
CREATE TYPE attendance_state    AS ENUM ('on_time', 'late', 'absent', 'on_break');
CREATE TYPE leave_state         AS ENUM ('pending', 'approved', 'declined');
CREATE TYPE campaign_state      AS ENUM ('draft', 'scheduled', 'sent');

-- ---------------------------------------------------------------------------
-- Store structure
-- ---------------------------------------------------------------------------
CREATE TABLE branches (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name          text NOT NULL,
    city          text,
    is_default    boolean NOT NULL DEFAULT false,
    created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE registers (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    branch_id     uuid NOT NULL REFERENCES branches(id),
    name          text NOT NULL,
    status        register_status NOT NULL DEFAULT 'closed',
    opened_by     uuid,                       -- FK → staff(id) (added after staff table)
    opened_at     timestamptz,
    float_amount  numeric(14, 2) NOT NULL DEFAULT 0,
    expected_cash numeric(14, 2),
    closed_at     timestamptz,
    UNIQUE (branch_id, name, opened_at)
);

-- ---------------------------------------------------------------------------
-- Identity, roles and permissions
-- ---------------------------------------------------------------------------
CREATE TABLE roles (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name          text NOT NULL UNIQUE,
    description   text,
    is_owner      boolean NOT NULL DEFAULT false,
    created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE permissions (
    id    text PRIMARY KEY,                  -- e.g. 'sales.view', 'inventory.*'
    label text
);

CREATE TABLE role_permissions (
    role_id       uuid NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    permission_id text NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
    PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE staff (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name          text NOT NULL,
    email         citext UNIQUE,
    phone         text,
    role_id       uuid NOT NULL REFERENCES roles(id),
    branch_id     uuid NOT NULL REFERENCES branches(id),
    status        staff_status NOT NULL DEFAULT 'invited',
    password_hash text,                      -- null until invited user sets one
    -- The counter PIN. Only a salted hash is stored; the check happens on the
    -- server (Argon2id), so the digits never reach a browser or a log line.
    pos_pin_hash  text,                      -- null until a manager sets one
    pos_pin_salt  text,
    -- The number a member types at a counter keypad. Unique, so it can be the
    -- login key on its own.
    pos_user_id   text UNIQUE,
    created_at    timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE registers
    ADD CONSTRAINT registers_opened_by_fkey
    FOREIGN KEY (opened_by) REFERENCES staff(id);

-- ---------------------------------------------------------------------------
-- Catalog: categories, brands, units, products
-- ---------------------------------------------------------------------------
CREATE TABLE categories (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    parent_id  uuid REFERENCES categories(id),
    name       text NOT NULL,
    UNIQUE (parent_id, name)
);

CREATE TABLE brands (
    id   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name text NOT NULL UNIQUE
);

CREATE TABLE units (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name              text NOT NULL UNIQUE,
    -- Doubles as the unit_code on products; the product form autowrites it.
    abbreviation      text NOT NULL,
    -- A base unit is what stock of a product is counted in. Its fraction is 1
    -- by definition, and only base units may fill a product's locked first row.
    is_base           boolean NOT NULL DEFAULT false,
    -- How many base units one always holds (Carton = 24). NULL = varies per
    -- product, so the product form must not autowrite a fraction.
    default_fraction  numeric(14,3) CHECK (default_fraction IS NULL OR default_fraction > 0),
    CHECK (NOT is_base OR default_fraction IS NULL OR default_fraction = 1)
);

-- The app-wide VAT master. Every tax picker lists these rows; no other table
-- or screen is allowed to own a percentage. kind decides which side of trade
-- may use a type: sale documents offer sale/both, purchase documents
-- purchase/both.
CREATE TABLE vat_types (
    id     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name   text NOT NULL UNIQUE,
    rate   numeric(5, 2) NOT NULL CHECK (rate >= 0 AND rate <= 100),
    kind   text NOT NULL CHECK (kind IN ('sale', 'purchase', 'both')),
    note   text,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE products (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    sku           text NOT NULL UNIQUE,
    barcode       text UNIQUE,
    name          text NOT NULL,
    category_id   uuid REFERENCES categories(id),
    brand_id      uuid REFERENCES brands(id),
    unit_id       uuid REFERENCES units(id),
    price         numeric(14, 2) NOT NULL CHECK (price >= 0),
    cost          numeric(14, 2) NOT NULL DEFAULT 0 CHECK (cost >= 0),
    -- Shared VAT types this product is sold and bought under. The document's
    -- own vat_type_id/tax below is what the paper shows; these decide the
    -- preselection and the reporting split.
    sale_vat_id       uuid REFERENCES vat_types(id),
    purchase_vat_id   uuid REFERENCES vat_types(id),
    reorder_point numeric(14, 3) NOT NULL DEFAULT 0,
    status        product_status NOT NULL DEFAULT 'active',
    created_at    timestamptz NOT NULL DEFAULT now(),
    archived_at   timestamptz
);

CREATE INDEX products_name_trgm_idx ON products USING gin (name gin_trgm_ops);
CREATE INDEX products_category_idx  ON products (category_id);

-- The units a product actually trades in, with the size of each one. This is
-- what makes a base-unit ledger work: stock is a count of the base unit, and
-- every other unit is a multiplier on it ("Carton = 24 Piece"). Without this
-- table a fraction would live only in the app, and a carton that changes size
-- next year would silently re-interpret documents written this year.
CREATE TABLE product_units (
    product_id   uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    unit_id      uuid NOT NULL REFERENCES units(id),
    -- How many BASE units one of these holds. Exactly 1 on the base row.
    fraction     numeric(14, 3) NOT NULL CHECK (fraction > 0),
    barcode      text,
    -- Vendor EANs and inner-pack labels that mean this same unit.
    alt_barcodes text[] NOT NULL DEFAULT '{}',
    -- This unit's own buying price. The base cost is derived, never stored here.
    cost_price   numeric(14, 2) NOT NULL DEFAULT 0 CHECK (cost_price >= 0),
    PRIMARY KEY (product_id, unit_id)
);
-- Scanning a pack code at the till or on a purchase line resolves to the unit.
CREATE INDEX product_units_barcode_idx ON product_units (barcode) WHERE barcode IS NOT NULL;

-- A product's base unit is immutable once it holds stock: `stock_levels.on_hand`
-- is a count of it, so re-basing would re-label history instead of converting
-- it. The app refuses the change (lib/data/uom baseUnitChangeError); a real
-- re-base is a new product or an explicit conversion document, never an UPDATE.

CREATE TABLE product_option_templates (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name       text NOT NULL,
    options    text[] NOT NULL DEFAULT '{}'
);

CREATE TABLE product_variants (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    product_id    uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    options       jsonb NOT NULL DEFAULT '{}',   -- {"size":"M","color":"Black"}
    sku           text NOT NULL UNIQUE,
    price_delta   numeric(14, 2) NOT NULL DEFAULT 0
);

-- ---------------------------------------------------------------------------
-- Inventory
-- ---------------------------------------------------------------------------
-- On-hand is a BASE-unit count and the only quantity a report may sum. When
-- valuation lands, store the inventory VALUE (money) beside it and derive the
-- average rate from it: money sums exactly, a rate does not, so qty × rate
-- accumulates rounding no physical count can ever reconcile.
CREATE TABLE stock_levels (
    product_id    uuid NOT NULL REFERENCES products(id),
    branch_id     uuid NOT NULL REFERENCES branches(id),
    on_hand       numeric(14, 3) NOT NULL DEFAULT 0 CHECK (on_hand >= 0),
    reserved      numeric(14, 3) NOT NULL DEFAULT 0,
    PRIMARY KEY (product_id, branch_id)
);

CREATE TABLE stock_movements (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    product_id    uuid NOT NULL REFERENCES products(id),
    branch_id     uuid NOT NULL REFERENCES branches(id),
    quantity      numeric(14, 3) NOT NULL,       -- positive in, negative out
    type          movement_type NOT NULL,
    reference     text,
    -- Why the movement happened (adjustment reason, count variance, return
    -- route). The audit asks every correction this question; a ledger row
    -- without an answer is indistinguishable from a mistake.
    note          text,
    staff_id      uuid REFERENCES staff(id),
    occurred_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX stock_movements_product_idx  ON stock_movements (product_id, occurred_at);
CREATE INDEX stock_movements_branch_idx   ON stock_movements (branch_id, occurred_at);

CREATE TABLE stock_adjustments (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    branch_id     uuid NOT NULL REFERENCES branches(id),
    reference     text NOT NULL UNIQUE,
    reason        text,
    state         adjustment_state NOT NULL DEFAULT 'pending',
    staff_id      uuid REFERENCES staff(id),
    approved_by   uuid REFERENCES staff(id),
    created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE stock_adjustment_lines (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    adjustment_id   uuid NOT NULL REFERENCES stock_adjustments(id) ON DELETE CASCADE,
    product_id      uuid NOT NULL REFERENCES products(id),
    quantity_change numeric(14, 3) NOT NULL
);

CREATE TABLE stock_transfers (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    reference       text NOT NULL UNIQUE,
    from_branch_id  uuid NOT NULL REFERENCES branches(id),
    to_branch_id    uuid NOT NULL REFERENCES branches(id),
    state           transfer_state NOT NULL DEFAULT 'draft',
    -- Free text from the transfer form (vehicle, handler, delivery window).
    -- An operation nobody can describe is an operation nobody can audit.
    notes           text,
    created_by      uuid REFERENCES staff(id),
    created_at      timestamptz NOT NULL DEFAULT now(),
    CHECK (from_branch_id <> to_branch_id)
);

CREATE TABLE stock_transfer_lines (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    transfer_id uuid NOT NULL REFERENCES stock_transfers(id) ON DELETE CASCADE,
    product_id  uuid NOT NULL REFERENCES products(id),
    -- BASE units. A transfer carries no money, so there is no paper figure to
    -- preserve: the typed "2 box ×12" is multiplied once on the way in, and the
    -- note is decomposed back for printing. Money documents do the opposite
    -- (see sale_items.quantity) because their totals depend on the typed unit.
    quantity    numeric(14, 3) NOT NULL CHECK (quantity > 0),
    unit_id          uuid REFERENCES units(id),
    unit_name        text,
    fraction         numeric(14, 3) NOT NULL DEFAULT 1 CHECK (fraction > 0),
    base_unit_name   text,
    -- One line per product per transfer: the form aggregates repeated picks,
    -- and this is where the database says so too.
    UNIQUE (transfer_id, product_id)
);
-- FK-only lookups (the transfer screen reads lines per header, the product
-- delete guard scans by product); Postgres does not index foreign keys itself.
CREATE INDEX stock_transfer_lines_transfer_idx ON stock_transfer_lines (transfer_id);
CREATE INDEX stock_transfer_lines_product_idx  ON stock_transfer_lines (product_id);

CREATE TABLE stock_counts (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    branch_id    uuid NOT NULL REFERENCES branches(id),
    reference    text NOT NULL UNIQUE,
    state        count_state NOT NULL DEFAULT 'in_progress',
    started_by   uuid REFERENCES staff(id),
    started_at   timestamptz NOT NULL DEFAULT now(),
    approved_by  uuid REFERENCES staff(id)
);

CREATE TABLE stock_count_lines (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    count_id      uuid NOT NULL REFERENCES stock_counts(id) ON DELETE CASCADE,
    product_id    uuid NOT NULL REFERENCES products(id),
    expected_qty  numeric(14, 3) NOT NULL,
    counted_qty   numeric(14, 3),
    variance      numeric(14, 3),
    -- When this line was actually counted. A re-count replaces the line rather
    -- than adding a twin, so one product+branch always has one live answer.
    counted_at    timestamptz
);

CREATE TABLE product_batches (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    product_id  uuid NOT NULL REFERENCES products(id),
    branch_id   uuid NOT NULL REFERENCES branches(id),
    batch_no    text NOT NULL,
    expires_on  date,
    quantity    numeric(14, 3) NOT NULL DEFAULT 0,
    UNIQUE (product_id, branch_id, batch_no)
);

-- ---------------------------------------------------------------------------
-- Customers and loyalty
-- ---------------------------------------------------------------------------
CREATE TABLE customer_groups (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name                text NOT NULL UNIQUE,
    default_credit_limit numeric(14, 2) NOT NULL DEFAULT 0
);

CREATE TABLE customers (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name            text NOT NULL,
    phone           text,
    email           citext,
    group_id        uuid REFERENCES customer_groups(id),
    credit_limit    numeric(14, 2) NOT NULL DEFAULT 0,
    due             numeric(14, 2) NOT NULL DEFAULT 0,
    loyalty_points  integer NOT NULL DEFAULT 0,
    -- Last time a due was actually paid, which is what ages a receivable. Declared
    -- here rather than by a later ALTER: `v_receivables_aging` reads it, and a view
    -- is validated when it is created, so the column has to exist first.
    due_last_paid_at timestamptz,
    notes           text,
    created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX customers_name_idx ON customers (name);

CREATE TABLE customer_segments (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name       text NOT NULL,
    rule       jsonb NOT NULL,               -- {"field":"visits","op":">=","value":30}
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE customer_follow_ups (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id uuid NOT NULL REFERENCES customers(id),
    note        text NOT NULL,
    due_on      date,
    done_at     timestamptz,
    created_by  uuid REFERENCES staff(id)
);

-- ---------------------------------------------------------------------------
-- Sales
-- ---------------------------------------------------------------------------
CREATE TABLE sales (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    receipt_no    text NOT NULL UNIQUE,
    branch_id     uuid NOT NULL REFERENCES branches(id),
    register_id   uuid REFERENCES registers(id),
    customer_id   uuid REFERENCES customers(id),
    staff_id      uuid REFERENCES staff(id),
    channel       sale_channel NOT NULL DEFAULT 'in_store',
    subtotal      numeric(14, 2) NOT NULL,
    discount      numeric(14, 2) NOT NULL DEFAULT 0,
    tax           numeric(14, 2) NOT NULL DEFAULT 0,
    -- The shared VAT type this sale was charged under, copied at issue time so
    -- a later rate change cannot rewrite paper (and a tax report can still say
    -- which type produced each number).
    vat_type_id   uuid REFERENCES vat_types(id),
    total         numeric(14, 2) NOT NULL,
    status        sale_status NOT NULL DEFAULT 'completed',
    created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sales_branch_created_idx ON sales (branch_id, created_at);
CREATE INDEX sales_staff_created_idx  ON sales (staff_id, created_at);

CREATE TABLE sale_items (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    sale_id     uuid NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
    product_id  uuid NOT NULL REFERENCES products(id),
    -- The quantity ON THE PAPER, in the snapshot unit below. It stays in the
    -- typed unit because money is computed from it (2 Carton × 20.00 = 40.00);
    -- converting it to base would make 48 × 0.833333 the receipt total.
    quantity    numeric(14, 3) NOT NULL CHECK (quantity > 0),
    -- The unit the line was rung in, copied at the moment of sale and never
    -- read back from product_units: a carton that later becomes 12 must not
    -- change what this receipt says.
    unit_id          uuid REFERENCES units(id),
    unit_name        text,
    fraction         numeric(14, 3) NOT NULL DEFAULT 1 CHECK (fraction > 0),
    base_unit_name   text,
    -- What the stock ledger and every quantity report read. Generated, so it
    -- can never disagree with quantity × fraction, and summing it across lines
    -- is valid even when the lines were rung in different units.
    quantity_base    numeric(14, 3) GENERATED ALWAYS AS (round(quantity * fraction, 3)) STORED,
    unit_price  numeric(14, 2) NOT NULL,
    discount    numeric(14, 2) NOT NULL DEFAULT 0,
    line_total  numeric(14, 2) NOT NULL,
    -- Derived projection for valuation and margin: line_total / quantity_base.
    -- Six decimals because it is a rate, not money printed on a document.
    base_unit_cost  numeric(14, 6)
);

CREATE TABLE sale_payments (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    sale_id     uuid NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
    method      payment_method NOT NULL,
    amount      numeric(14, 2) NOT NULL,
    reference   text,                          -- auth code / wallet txn id
    created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE quotations (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    quote_no    text NOT NULL UNIQUE,
    branch_id   uuid NOT NULL REFERENCES branches(id),
    customer_id uuid REFERENCES customers(id),
    staff_id    uuid REFERENCES staff(id),
    total       numeric(14, 2) NOT NULL,
    valid_until date,
    converted_sale_id uuid REFERENCES sales(id),
    created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sale_returns (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    sale_id     uuid NOT NULL REFERENCES sales(id),
    return_no   text NOT NULL UNIQUE,
    staff_id    uuid REFERENCES staff(id),
    amount      numeric(14, 2) NOT NULL CHECK (amount >= 0),
    reason      text,
    -- Whether the goods physically went back on the shelf. A damaged return
    -- refunds money without a stock movement; the flag is what lets the
    -- movement ledger and the return row reconcile either way.
    restocked   boolean NOT NULL DEFAULT true,
    created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sale_return_lines (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    return_id   uuid NOT NULL REFERENCES sale_returns(id) ON DELETE CASCADE,
    sale_item_id uuid NOT NULL REFERENCES sale_items(id),
    quantity    numeric(14, 3) NOT NULL
);
-- Both are FK-only lookups the return form hits per receipt; Postgres does not
-- index foreign keys on its own.
CREATE INDEX sale_returns_sale_idx    ON sale_returns (sale_id);
CREATE INDEX sale_return_lines_ret_idx ON sale_return_lines (return_id);

CREATE TABLE held_orders (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    branch_id   uuid NOT NULL REFERENCES branches(id),
    register_id uuid REFERENCES registers(id),
    staff_id    uuid REFERENCES staff(id),
    cart        jsonb NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Purchases
-- ---------------------------------------------------------------------------
CREATE TABLE suppliers (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name          text NOT NULL,
    phone         text,
    email         citext,
    balance       numeric(14, 2) NOT NULL DEFAULT 0,
    overdue_balance numeric(14, 2) NOT NULL DEFAULT 0,
    created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE supplier_products (
    supplier_id uuid NOT NULL REFERENCES suppliers(id),
    product_id  uuid NOT NULL REFERENCES products(id),
    PRIMARY KEY (supplier_id, product_id)
);

CREATE TABLE purchase_orders (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    order_no      text NOT NULL UNIQUE,
    supplier_id   uuid NOT NULL REFERENCES suppliers(id),
    branch_id     uuid NOT NULL REFERENCES branches(id),
    status        po_status NOT NULL DEFAULT 'draft',
    ordered_at    date,
    expected_at   date,
    total         numeric(14, 2) NOT NULL DEFAULT 0,
    -- Purchase VAT applied to this order, as chosen when it was raised.
    vat_type_id   uuid REFERENCES vat_types(id),
    created_by    uuid REFERENCES staff(id),
    created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE purchase_order_lines (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    po_id       uuid NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
    product_id  uuid NOT NULL REFERENCES products(id),
    -- The quantity ORDERED, in the supplier's unit (the snapshot below). Money
    -- is computed from it, so it is not converted here.
    quantity    numeric(14, 3) NOT NULL,
    unit_id          uuid REFERENCES units(id),
    unit_name        text,
    fraction         numeric(14, 3) NOT NULL DEFAULT 1 CHECK (fraction > 0),
    base_unit_name   text,
    -- Summable across lines: what receiving compares against and what the
    -- ledger will post. Generated from the two columns above.
    quantity_base    numeric(14, 3) GENERATED ALWAYS AS (round(quantity * fraction, 3)) STORED,
    -- Per the ordered unit, as the supplier's paper states it. The line amount
    -- is the money truth; a base cost is derived (lib/data/uom baseRate).
    unit_cost   numeric(14, 2) NOT NULL
);

-- The delivery half of a purchase. In this shop the supplier's invoice and the
-- goods arrive as one document, so the app posts stock straight from the invoice
-- (lib/data/purchasing receivePurchaseInvoice) and does not write a receipt row
-- yet. The table stays because "what physically arrived" is a different fact
-- from "what was billed", and a shop taking several deliveries against one
-- invoice needs to record them separately.
CREATE TABLE goods_receipts (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    po_id       uuid REFERENCES purchase_orders(id),
    receipt_no  text NOT NULL UNIQUE,
    branch_id   uuid NOT NULL REFERENCES branches(id),
    received_by uuid REFERENCES staff(id),
    received_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE goods_receipt_lines (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    receipt_id    uuid NOT NULL REFERENCES goods_receipts(id) ON DELETE CASCADE,
    po_line_id    uuid REFERENCES purchase_order_lines(id),
    product_id    uuid NOT NULL REFERENCES products(id),
    -- The quantity RECEIVED, in the unit the delivery note uses. Posting to
    -- stock reads quantity_base, so the conversion happens in the database
    -- once, not again in the receiving screen.
    quantity      numeric(14, 3) NOT NULL,
    unit_id          uuid REFERENCES units(id),
    unit_name        text,
    fraction         numeric(14, 3) NOT NULL DEFAULT 1 CHECK (fraction > 0),
    base_unit_name   text,
    quantity_base    numeric(14, 3) GENERATED ALWAYS AS (round(quantity * fraction, 3)) STORED
);

CREATE TABLE supplier_bills (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    bill_no     text NOT NULL UNIQUE,
    supplier_id uuid NOT NULL REFERENCES suppliers(id),
    po_id       uuid REFERENCES purchase_orders(id),
    total       numeric(14, 2) NOT NULL,
    paid        numeric(14, 2) NOT NULL DEFAULT 0,
    status      bill_status NOT NULL DEFAULT 'open',
    billed_on   date,
    due_on      date,
    created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE supplier_payments (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    bill_id     uuid NOT NULL REFERENCES supplier_bills(id),
    amount      numeric(14, 2) NOT NULL,
    method      payment_method NOT NULL,
    paid_at     date NOT NULL,
    recorded_by uuid REFERENCES staff(id)
);

CREATE TABLE purchase_returns (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    return_no     text NOT NULL UNIQUE,
    supplier_id   uuid NOT NULL REFERENCES suppliers(id),
    amount        numeric(14, 2) NOT NULL CHECK (amount >= 0),
    reason        text,
    -- Specific-invoice mode: the receipt the goods go back against. Wildcard
    -- mode instead names the purchase period the claim was raised over.
    goods_receipt_id uuid REFERENCES goods_receipts(id),
    period_from   date,
    period_to     date,
    -- One warehouse for the whole return, or a warehouse chosen per line.
    warehouse_mode text NOT NULL DEFAULT 'single' CHECK (warehouse_mode IN ('single', 'multi')),
    -- Where the refunded value lands: an account (its balance rises) or, when
    -- NULL, a credit note written against the supplier's open bills. Exactly
    -- one destination per return — money with no account is money untraceable.
    -- The FK is added after `accounts` is created: this table is declared
    -- before the accounting section, so a column-level reference here aborts
    -- the whole script on a fresh database.
    account_id    uuid,
    created_by    uuid REFERENCES staff(id),
    created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX purchase_returns_supplier_idx ON purchase_returns (supplier_id, created_at);
CREATE INDEX purchase_returns_receipt_idx  ON purchase_returns (goods_receipt_id);

-- What physically left stock, per warehouse. The stock deduction and the
-- movement rows are derived from these lines; quantity > 0 with the branch on
-- every row is what lets a multi-warehouse return reconcile line by line.
CREATE TABLE purchase_return_lines (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    return_id     uuid NOT NULL REFERENCES purchase_returns(id) ON DELETE CASCADE,
    product_id    uuid NOT NULL REFERENCES products(id),
    branch_id     uuid NOT NULL REFERENCES branches(id),
    quantity      numeric(14, 3) NOT NULL CHECK (quantity > 0),
    unit_cost     numeric(14, 2) NOT NULL CHECK (unit_cost >= 0),
    UNIQUE (return_id, product_id, branch_id)
);
CREATE INDEX purchase_return_lines_product_idx ON purchase_return_lines (product_id);
CREATE INDEX purchase_return_lines_branch_idx  ON purchase_return_lines (branch_id);

-- ---------------------------------------------------------------------------
-- Accounting
-- ---------------------------------------------------------------------------
CREATE TABLE accounts (
    id      uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code    text NOT NULL UNIQUE,            -- '1000', '4000', …
    name    text NOT NULL,
    type    text NOT NULL CHECK (type IN ('asset','liability','equity','income','expense')),
    parent_id uuid REFERENCES accounts(id)
);

ALTER TABLE purchase_returns
    ADD CONSTRAINT purchase_returns_account_id_fkey
    FOREIGN KEY (account_id) REFERENCES accounts(id);

CREATE TABLE fiscal_periods (
    id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name     text NOT NULL,                  -- 'December 2026'
    starts_on date NOT NULL,
    ends_on  date NOT NULL,
    closed_at timestamptz,
    UNIQUE (starts_on, ends_on)
);

CREATE TABLE journal_entries (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    entry_no    text NOT NULL UNIQUE,
    period_id   uuid REFERENCES fiscal_periods(id),
    description text NOT NULL,
    posted_by   uuid REFERENCES staff(id),
    posted_at   timestamptz NOT NULL DEFAULT now(),
    reversed_entry_id uuid REFERENCES journal_entries(id)
);

CREATE TABLE journal_lines (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    entry_id    uuid NOT NULL REFERENCES journal_entries(id) ON DELETE CASCADE,
    account_id  uuid NOT NULL REFERENCES accounts(id),
    debit       numeric(14, 2) NOT NULL DEFAULT 0,
    credit      numeric(14, 2) NOT NULL DEFAULT 0,
    CHECK (debit >= 0 AND credit >= 0 AND (debit = 0 OR credit = 0))
);

CREATE TABLE expenses (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    category    text NOT NULL,
    description text,
    amount      numeric(14, 2) NOT NULL CHECK (amount > 0),
    paid_from_account_id uuid REFERENCES accounts(id),
    spent_on    date NOT NULL,
    staff_id    uuid REFERENCES staff(id),
    created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE owner_loans (
    id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    kind     text NOT NULL CHECK (kind IN ('in','out','loan')),
    amount   numeric(14, 2) NOT NULL,
    note     text,
    on_date  date NOT NULL
);

CREATE TABLE fixed_assets (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name           text NOT NULL,
    category       text,
    cost           numeric(14, 2) NOT NULL,
    purchase_date  date NOT NULL,
    depreciation_rate numeric(5, 2) NOT NULL DEFAULT 0,   -- percent per year
    account_id     uuid REFERENCES accounts(id)
);

-- ---------------------------------------------------------------------------
-- Marketing
-- ---------------------------------------------------------------------------
CREATE TABLE message_templates (
    id       uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name     text NOT NULL,
    channel  text NOT NULL CHECK (channel IN ('sms','email','whatsapp','push')),
    body     text NOT NULL
);

CREATE TABLE campaigns (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name        text NOT NULL,
    template_id uuid REFERENCES message_templates(id),
    audience    text,
    state       campaign_state NOT NULL DEFAULT 'draft',
    sent_count  integer NOT NULL DEFAULT 0,
    opened_count integer NOT NULL DEFAULT 0,
    created_by  uuid REFERENCES staff(id),
    created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE coupons (
    id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code      text NOT NULL UNIQUE,
    kind      text NOT NULL CHECK (kind IN ('percent','fixed')),
    value     numeric(14, 2) NOT NULL,
    max_uses  integer,
    used_count integer NOT NULL DEFAULT 0,
    active    boolean NOT NULL DEFAULT true,
    valid_until date
);

CREATE TABLE promotions (
    id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name      text NOT NULL,
    kind      text NOT NULL,                 -- 'time_discount','bundle','category'
    rule      jsonb NOT NULL,
    active    boolean NOT NULL DEFAULT true,
    starts_at timestamptz,
    ends_at   timestamptz
);

CREATE TABLE gift_cards (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    code       text NOT NULL UNIQUE,
    balance    numeric(14, 2) NOT NULL DEFAULT 0 CHECK (balance >= 0),
    customer_id uuid REFERENCES customers(id),
    active     boolean NOT NULL DEFAULT true,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- HR
-- ---------------------------------------------------------------------------
CREATE TABLE employee_profiles (
    staff_id     uuid PRIMARY KEY REFERENCES staff(id) ON DELETE CASCADE,
    hired_on     date,
    salary       numeric(14, 2),
    pay_period   text CHECK (pay_period IN ('monthly','biweekly','weekly'))
);

CREATE TABLE attendance (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    staff_id   uuid NOT NULL REFERENCES staff(id),
    work_date  date NOT NULL,
    clock_in   timestamptz,
    clock_out  timestamptz,
    state      attendance_state,
    UNIQUE (staff_id, work_date)
);

CREATE TABLE shifts (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    staff_id    uuid NOT NULL REFERENCES staff(id),
    branch_id   uuid NOT NULL REFERENCES branches(id),
    starts_at   timestamptz NOT NULL,
    ends_at     timestamptz NOT NULL,
    CHECK (ends_at > starts_at)
);

CREATE TABLE leave_requests (
    id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    staff_id  uuid NOT NULL REFERENCES staff(id),
    kind      text NOT NULL,                 -- 'annual','sick','unpaid'
    starts_on date NOT NULL,
    ends_on   date NOT NULL,
    days      integer NOT NULL,
    reason    text,
    state     leave_state NOT NULL DEFAULT 'pending',
    decided_by uuid REFERENCES staff(id),
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE pay_runs (
    id        uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    period    text NOT NULL,
    starts_on date NOT NULL,
    ends_on   date NOT NULL,
    state     text NOT NULL DEFAULT 'draft' CHECK (state IN ('draft','approved','paid')),
    total     numeric(14, 2) NOT NULL DEFAULT 0,
    approved_by uuid REFERENCES staff(id)
);

CREATE TABLE pay_run_lines (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    pay_run_id uuid NOT NULL REFERENCES pay_runs(id) ON DELETE CASCADE,
    staff_id   uuid NOT NULL REFERENCES staff(id),
    hours      numeric(8, 2) NOT NULL DEFAULT 0,
    amount     numeric(14, 2) NOT NULL DEFAULT 0
);

CREATE TABLE hr_claims (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    staff_id   uuid NOT NULL REFERENCES staff(id),
    title      text NOT NULL,
    amount     numeric(14, 2) NOT NULL,
    state      leave_state NOT NULL DEFAULT 'pending',
    submitted_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE job_openings (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    title      text NOT NULL,
    branch_id  uuid REFERENCES branches(id),
    state      text NOT NULL DEFAULT 'open' CHECK (state IN ('open','closed')),
    opened_at  timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Cross-cutting
-- ---------------------------------------------------------------------------
CREATE TABLE notifications (
    id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    staff_id   uuid REFERENCES staff(id),     -- null = broadcast to role
    role_id    uuid REFERENCES roles(id),
    kind       notification_kind NOT NULL,
    title      text NOT NULL,
    body       text NOT NULL,
    link       text,
    read_at    timestamptz,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_staff_idx ON notifications (staff_id, created_at DESC);

CREATE TABLE activity_log (
    id         bigserial PRIMARY KEY,
    staff_id   uuid REFERENCES staff(id),
    action     text NOT NULL,
    target     text,
    metadata   jsonb,
    created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX activity_log_staff_idx ON activity_log (staff_id, created_at DESC);

CREATE TABLE settings (
    key        text PRIMARY KEY,             -- 'store.name', 'tax.rate', 'pos.*'
    value      jsonb NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Helpful reporting views
-- ---------------------------------------------------------------------------
CREATE VIEW v_stock_status AS
SELECT sl.product_id,
       sl.branch_id,
       sl.on_hand,
       sl.reserved,
       p.reorder_point,
       CASE
         WHEN sl.on_hand <= 0 THEN 'out'::stock_status
         WHEN sl.on_hand <= p.reorder_point THEN 'low'::stock_status
         ELSE 'in_stock'::stock_status
       END AS status
FROM stock_levels sl
JOIN products p ON p.id = sl.product_id;

-- Customer dues bucketed by age. overdue_since can be updated by a job when
-- dues are recorded; 'unknown' means no due-tracking timestamp yet.
CREATE VIEW v_receivables_aging AS
SELECT c.id AS customer_id,
       c.name,
       c.due,
       CASE
         WHEN c.due <= 0 THEN 'none'
         ELSE COALESCE(
           CASE
             WHEN c.due_last_paid_at IS NULL THEN 'unknown'
             WHEN now() - c.due_last_paid_at < interval '30 days' THEN '1_30'
             WHEN now() - c.due_last_paid_at < interval '60 days' THEN '31_60'
             ELSE 'over_90'
           END, 'unknown')
        END AS bucket
FROM customers c;


-- ---------------------------------------------------------------------------
-- POS counters
--
-- A till is a place, not a preference: it owns its paper, tax treatment, receipt
-- sequence, drawer rules and the credential that authorises an override. Every
-- rule the client enforces is repeated here as a constraint, because a browser
-- can be bypassed and the database cannot.
-- ---------------------------------------------------------------------------

CREATE TABLE pos_terminals (
    id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    branch_id              uuid NOT NULL REFERENCES branches(id),
    name                   text NOT NULL,
    is_active              boolean NOT NULL DEFAULT true,
    -- Printing
    paper_format           text NOT NULL DEFAULT 'thermal_80'
                           CHECK (paper_format IN ('thermal_80', 'thermal_58', 'a4')),
    print_on_sale          boolean NOT NULL DEFAULT true,
    show_logo              boolean NOT NULL DEFAULT true,
    show_tin               boolean NOT NULL DEFAULT true,
    show_tax_lines         boolean NOT NULL DEFAULT true,
    show_item_code         boolean NOT NULL DEFAULT false,
    show_cashier           boolean NOT NULL DEFAULT false,
    show_barcode           boolean NOT NULL DEFAULT false,
    header_text            text NOT NULL DEFAULT '',
    footer_text            text NOT NULL DEFAULT '',
    return_policy          text NOT NULL DEFAULT '',
    -- Money
    tax_rate               numeric(5, 2) NOT NULL DEFAULT 0 CHECK (tax_rate BETWEEN 0 AND 100),
    -- The till's sale VAT type; tax_rate is its echo, so the till maths keeps a
    -- plain number while the choice itself comes from the shared master.
    vat_type_id            uuid REFERENCES vat_types(id),
    tax_inclusive          boolean NOT NULL DEFAULT false,
    rounding_increment     numeric(6, 2) NOT NULL DEFAULT 0 CHECK (rounding_increment >= 0),
    quick_amounts          numeric(14, 2)[] NOT NULL DEFAULT '{}',
    receipt_prefix         text NOT NULL CHECK (receipt_prefix ~ '^[A-Z0-9]{2,6}$'),
    receipt_next           integer NOT NULL DEFAULT 1 CHECK (receipt_next > 0),
    default_customer_name  text NOT NULL DEFAULT 'Walk-in Customer',
    -- What the cashier may do
    require_shift          boolean NOT NULL DEFAULT true,
    require_customer       boolean NOT NULL DEFAULT false,
    customer_above         numeric(14, 2) NOT NULL DEFAULT 0 CHECK (customer_above >= 0),
    allow_discount         boolean NOT NULL DEFAULT true,
    max_discount_percent   numeric(5, 2) NOT NULL DEFAULT 0 CHECK (max_discount_percent BETWEEN 0 AND 100),
    allow_price_change     boolean NOT NULL DEFAULT false,
    allow_negative_stock   boolean NOT NULL DEFAULT false,
    enter_adds_first       boolean NOT NULL DEFAULT true,
    clear_search_after_add boolean NOT NULL DEFAULT true,
    hold_expiry_minutes    integer NOT NULL DEFAULT 240 CHECK (hold_expiry_minutes >= 0),
    -- Override credential. Only a hash is stored, and only the server compares it;
    -- the PIN never leaves the request that typed it.
    require_approval       boolean NOT NULL DEFAULT false,
    approval_pin_hash      text,
    approval_pin_salt      text,
    void_window_minutes    integer NOT NULL DEFAULT 15 CHECK (void_window_minutes >= 0),
    cash_out_limit         numeric(14, 2) NOT NULL DEFAULT 0 CHECK (cash_out_limit >= 0),
    created_at             timestamptz NOT NULL DEFAULT now(),
    updated_at             timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT pos_terminals_approval_needs_pin
        CHECK (NOT (is_active AND require_approval) OR approval_pin_hash IS NOT NULL)
);

-- Two counters cannot share a name (the switcher) or a prefix (the receipt
-- sequence), and a live counter cannot run with approval switched on and no PIN.
CREATE UNIQUE INDEX pos_terminals_name_key   ON pos_terminals (lower(name));
CREATE UNIQUE INDEX pos_terminals_prefix_key ON pos_terminals (receipt_prefix);

-- Who may stand behind a counter. An empty set means any active member of staff.
CREATE TABLE pos_terminal_staff (
    terminal_id uuid NOT NULL REFERENCES pos_terminals(id) ON DELETE CASCADE,
    staff_id    uuid NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
    PRIMARY KEY (terminal_id, staff_id)
);

-- A drawer belongs to exactly one counter and to exactly one shift.
ALTER TABLE registers
    ADD COLUMN IF NOT EXISTS terminal_id  uuid REFERENCES pos_terminals(id),
    ADD COLUMN IF NOT EXISTS cash_sales   numeric(14, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS counted_cash numeric(14, 2),
    ADD COLUMN IF NOT EXISTS variance     numeric(14, 2),
    ADD COLUMN IF NOT EXISTS closed_by    uuid REFERENCES staff(id);

-- The invariant the till relies on: one open drawer per counter. Enforced here
-- because two open floats on one counter is a cash count nobody can explain.
CREATE UNIQUE INDEX registers_one_open_per_terminal
    ON registers (terminal_id)
    WHERE status = 'open' AND terminal_id IS NOT NULL;

-- The sale side of the same story: which counter took it, how it was priced, and
-- who reversed it.
ALTER TABLE sales
    ADD COLUMN IF NOT EXISTS terminal_id     uuid REFERENCES pos_terminals(id),
    ADD COLUMN IF NOT EXISTS tax_rate        numeric(5, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS line_discount   numeric(14, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS tax_inclusive   boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS rounding        numeric(14, 2) NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS voided_at       timestamptz,
    ADD COLUMN IF NOT EXISTS voided_by       uuid REFERENCES staff(id),
    ADD COLUMN IF NOT EXISTS void_reason     text;

CREATE INDEX sales_terminal_created_idx ON sales (terminal_id, created_at DESC);

-- Parked baskets. They hold stock intent, not stock, so they expire.
CREATE TABLE pos_holds (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    terminal_id   uuid NOT NULL REFERENCES pos_terminals(id) ON DELETE CASCADE,
    hold_number   integer NOT NULL,
    staff_id      uuid REFERENCES staff(id),
    customer_id   uuid REFERENCES customers(id),
    customer_name text NOT NULL DEFAULT 'Walk-in Customer',
    lines         jsonb NOT NULL,          -- priced at hold time, reloaded as-is
    created_at    timestamptz NOT NULL DEFAULT now(),
    expires_at    timestamptz,
    UNIQUE (terminal_id, hold_number)
);

-- The counter's own log. Append-only: an audit entry that can be edited is not an
-- audit entry. The trigger below refuses UPDATE and DELETE outright, so even the
-- application role cannot rewrite history.
CREATE TABLE pos_audit_events (
    id            bigserial PRIMARY KEY,
    terminal_id   uuid REFERENCES pos_terminals(id),
    branch_id     uuid REFERENCES branches(id),
    kind          text NOT NULL CHECK (kind IN (
                      'shift-open', 'shift-close', 'cash-in', 'cash-out',
                      'sale', 'void', 'hold', 'resume', 'operator', 'config', 'reprint')),
    actor_id      uuid REFERENCES staff(id),
    actor_name    text NOT NULL,
    amount        numeric(14, 2),
    reference     text,
    detail        text NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pos_audit_terminal_idx ON pos_audit_events (terminal_id, created_at DESC);
CREATE INDEX pos_audit_kind_idx     ON pos_audit_events (kind, created_at DESC);

CREATE OR REPLACE FUNCTION pos_audit_append_only() RETURNS trigger AS $$
BEGIN
    RAISE EXCEPTION 'pos_audit_events is append-only: % is not allowed', TG_OP;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER pos_audit_no_change
    BEFORE UPDATE OR DELETE ON pos_audit_events
    FOR EACH ROW EXECUTE FUNCTION pos_audit_append_only();

-- Cash in / cash out against an open drawer. A move with no reason is the entry
-- an auditor asks about, so the note is expected to be filled in.
CREATE TABLE cash_movements (
    id          bigserial PRIMARY KEY,
    register_id uuid NOT NULL REFERENCES registers(id) ON DELETE CASCADE,
    kind        text NOT NULL CHECK (kind IN ('in', 'out')),
    amount      numeric(14, 2) NOT NULL CHECK (amount > 0),
    note        text,
    staff_id    uuid REFERENCES staff(id),
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX cash_movements_register_idx ON cash_movements (register_id, created_at);

-- What is in the drawer right now, as one number, so a manager never has to
-- recompute it in their head from float + sales + moves.
CREATE VIEW v_pos_drawer AS
SELECT r.id                                  AS register_id,
       r.terminal_id,
       t.name                                AS terminal_name,
       r.status,
       r.float_amount + r.cash_sales
         + COALESCE(SUM(CASE WHEN m.kind = 'in' THEN m.amount ELSE -m.amount END), 0) AS expected_cash
FROM registers r
LEFT JOIN pos_terminals t ON t.id = r.terminal_id
LEFT JOIN cash_movements m ON m.register_id = r.id
GROUP BY r.id, r.terminal_id, t.name, r.status, r.float_amount, r.cash_sales;

-- ---------------------------------------------------------------------------
-- POS at scale
--
-- Two years of trading is millions of sales, receipts and audit entries. The
-- rules that keep those tables usable:
--
--   1. a receipt number is allocated by the database, not by the client;
--   2. a sale carries an idempotency key, so a retry writes once;
--   3. every list is a keyset page over an index, never an OFFSET or a full scan;
--   4. the append-only tables are partitioned by month and pruned by date.
-- ---------------------------------------------------------------------------

-- Atomic numbering. `UPDATE ... RETURNING` takes a row lock, so two tills asking
-- at the same instant get 50001 and 50002, never the same number twice.
CREATE TABLE receipt_sequences (
    terminal_id  uuid PRIMARY KEY REFERENCES pos_terminals(id) ON DELETE CASCADE,
    next_number  bigint NOT NULL DEFAULT 1 CHECK (next_number > 0),
    updated_at   timestamptz NOT NULL DEFAULT now()
);

CREATE OR REPLACE FUNCTION next_receipt_number(p_terminal uuid)
RETURNS bigint AS $$
    UPDATE receipt_sequences
       SET next_number = next_number + 1,
           updated_at  = now()
     WHERE terminal_id = p_terminal
    RETURNING next_number - 1;
$$ LANGUAGE sql;

-- A retried sale must not charge twice. The unique index is the guarantee; a
-- client-side check is only a courtesy.
ALTER TABLE sales
    ADD COLUMN IF NOT EXISTS idempotency_key text;

CREATE UNIQUE INDEX sales_idempotency_key
    ON sales (idempotency_key)
    WHERE idempotency_key IS NOT NULL;

-- The receipts themselves. The client has issued these for a while; this is the
-- table they belong in. A document is a snapshot — prices, footer and flags are
-- copied at issue time — so a reprint never changes when the catalog does.
CREATE TABLE print_documents (
    id             uuid NOT NULL DEFAULT gen_random_uuid(),
    terminal_id    uuid REFERENCES pos_terminals(id),
    branch_id      uuid REFERENCES branches(id),
    kind           text NOT NULL,
    number         text NOT NULL,
    source_id      uuid,
    party_name     text NOT NULL,
    payload        jsonb NOT NULL,          -- the whole stored document
    total          numeric(14, 2) NOT NULL,
    tax            numeric(14, 2) NOT NULL DEFAULT 0,
    print_count    integer NOT NULL DEFAULT 0,
    issued_at      timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (id, issued_at)
) PARTITION BY RANGE (issued_at);

CREATE UNIQUE INDEX print_documents_number_key ON print_documents (terminal_id, number, issued_at);
CREATE INDEX print_documents_page_idx ON print_documents (terminal_id, issued_at DESC, id DESC);

-- One partition per month, created ahead of time by a job. A receipt older than
-- the retention window is dropped by detaching its partition, not by a DELETE
-- that would take an hour and bloat the table.
CREATE TABLE print_documents_2026_12 PARTITION OF print_documents
    FOR VALUES FROM ('2026-12-01') TO ('2027-01-01');
CREATE TABLE print_documents_2027_01 PARTITION OF print_documents
    FOR VALUES FROM ('2027-01-01') TO ('2027-02-01');

-- The same shape for the audit log: it only grows, and every read is "this
-- counter, newest first, one page". Partitioning keeps both cheap.
--   ALTER TABLE pos_audit_events ... PARTITION BY RANGE (created_at)
-- Existing deployments migrate with pg_partman, or by creating the partitioned
-- table alongside and moving rows a month at a time.
CREATE INDEX IF NOT EXISTS pos_audit_page_idx
    ON pos_audit_events (terminal_id, created_at DESC, id DESC);

-- The access paths the screens actually use. Without these every page is a
-- sequential scan once the tables are big.
CREATE INDEX IF NOT EXISTS sales_terminal_page_idx
    ON sales (terminal_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS registers_terminal_opened_idx
    ON registers (terminal_id, opened_at DESC);

-- A shift's expected cash is float + cash sales + moves. Summing the moves on
-- every read is fine for one shift and wrong for a year of them, so `cash_sales`
-- is kept on the register row (added with the POS tables above) and updated in
-- the same transaction as the move.

-- ---------------------------------------------------------------------------
-- POS login and session
--
-- A counter opens for a member of staff who proved themselves with a PIN, and it
-- opens at the warehouse their record points at. The session, not the screen,
-- decides who is selling and from where.
-- ---------------------------------------------------------------------------

-- One row per open counter. The operator and the warehouse come from the staff
-- record at login; a session is ended by locking the counter, never edited.
CREATE TABLE pos_sessions (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    terminal_id uuid NOT NULL REFERENCES pos_terminals(id) ON DELETE CASCADE,
    staff_id    uuid NOT NULL REFERENCES staff(id),
    branch_id   uuid NOT NULL REFERENCES branches(id),
    logged_in_at timestamptz NOT NULL DEFAULT now(),
    locked_at   timestamptz,
    UNIQUE (terminal_id, locked_at)
);

-- One open session per counter. The database refuses a second login while the
-- first is still unlocked.
CREATE UNIQUE INDEX pos_sessions_one_open_per_terminal
    ON pos_sessions (terminal_id)
    WHERE locked_at IS NULL;

-- The server keeps the failed-attempt counter per device and per member, which is
-- what makes a lockout mean something. The client's countdown is only a courtesy.
CREATE TABLE pos_login_attempts (
    id          bigserial PRIMARY KEY,
    terminal_id uuid REFERENCES pos_terminals(id),
    staff_id    uuid REFERENCES staff(id),
    ok          boolean NOT NULL,
    device_id   text,
    at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX pos_login_attempts_window_idx ON pos_login_attempts (staff_id, at DESC);

-- Warehouse membership is enforced here, not in the UI. The composite foreign
-- key makes it impossible to write a session whose branch differs from the
-- member's own: there is no such pair in staff, so there can be no such session.
CREATE UNIQUE INDEX staff_id_branch_key ON staff (id, branch_id);

ALTER TABLE pos_sessions
    ADD CONSTRAINT pos_sessions_staff_at_own_branch
    FOREIGN KEY (staff_id, branch_id) REFERENCES staff (id, branch_id);

-- ---------------------------------------------------------------------------
-- Purchase price history
--
-- "What did this cost last time, and from whom?" is answered from the invoice
-- lines, not a side table. The line copies the invoice date onto itself, so the
-- history query is one index range scan per product:
--
--     WHERE product_id = $1 AND issued_at >= now() - interval
--     ORDER BY issued_at DESC LIMIT 50
-- ---------------------------------------------------------------------------

CREATE TABLE purchase_invoices (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    invoice_no   text NOT NULL UNIQUE,
    supplier_id  uuid NOT NULL REFERENCES suppliers(id),
    branch_id    uuid REFERENCES branches(id),
    supplier_ref text,
    subtotal     numeric(14, 2) NOT NULL,
    discount     numeric(14, 2) NOT NULL DEFAULT 0,
    tax          numeric(14, 2) NOT NULL DEFAULT 0,
    -- Purchase VAT type charged on this invoice, captured at issue time.
    vat_type_id  uuid REFERENCES vat_types(id),
    freight      numeric(14, 2) NOT NULL DEFAULT 0,
    total        numeric(14, 2) NOT NULL,
    paid         numeric(14, 2) NOT NULL DEFAULT 0,
    status       bill_status NOT NULL DEFAULT 'open',
    notes        text,
    issued_at    timestamptz NOT NULL DEFAULT now(),
    due_at       timestamptz,
    -- In this shop the supplier's invoice and the delivery are one document:
    -- creating the invoice is what puts goods on the shelf. This flag is the
    -- record that it happened, and the guard that stops a retry posting twice.
    stock_posted boolean NOT NULL DEFAULT false,
    posted_at    timestamptz
);

-- The line copies the invoice's date and the supplier onto itself at save time.
-- That denormalization is what makes per-product price history one index seek
-- instead of a join across ten million lines.
CREATE TABLE purchase_invoice_lines (
    id           uuid NOT NULL DEFAULT gen_random_uuid(),
    invoice_id   uuid NOT NULL REFERENCES purchase_invoices(id) ON DELETE CASCADE,
    product_id   uuid NOT NULL REFERENCES products(id),
    -- The quantity on the supplier's paper, in the unit it was bought in.
    quantity     numeric(14, 3) NOT NULL,
    -- The unit snapshot: a carton that changes size next year must not
    -- re-interpret what this delivery was.
    unit_id          uuid REFERENCES units(id),
    unit_name        text,
    fraction         numeric(14, 3) NOT NULL DEFAULT 1 CHECK (fraction > 0),
    base_unit_name   text,
    -- What the stock ledger posts. Generated, so the base figure can never
    -- disagree with the paper quantity × its fraction.
    quantity_base    numeric(14, 3) GENERATED ALWAYS AS (round(quantity * fraction, 3)) STORED,
    unit_cost    numeric(14, 2) NOT NULL,
    issued_at    timestamptz NOT NULL,
    supplier_id  uuid NOT NULL REFERENCES suppliers(id),
    PRIMARY KEY (id, issued_at)
) PARTITION BY RANGE (issued_at);

CREATE INDEX purchase_history_idx
    ON purchase_invoice_lines (product_id, issued_at DESC, supplier_id);

-- The same shape backs the PO lines the receiving flow reads.
CREATE INDEX IF NOT EXISTS purchase_order_lines_product_idx
    ON purchase_order_lines (product_id);
