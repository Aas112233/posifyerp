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
CREATE TYPE movement_type       AS ENUM ('sale', 'purchase', 'adjustment', 'transfer_in', 'transfer_out', 'return');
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
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name          text NOT NULL UNIQUE,
    abbreviation  text NOT NULL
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
    reorder_point numeric(14, 3) NOT NULL DEFAULT 0,
    status        product_status NOT NULL DEFAULT 'active',
    created_at    timestamptz NOT NULL DEFAULT now(),
    archived_at   timestamptz
);

CREATE INDEX products_name_trgm_idx ON products USING gin (name gin_trgm_ops);
CREATE INDEX products_category_idx  ON products (category_id);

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
    created_by      uuid REFERENCES staff(id),
    created_at      timestamptz NOT NULL DEFAULT now(),
    CHECK (from_branch_id <> to_branch_id)
);

CREATE TABLE stock_transfer_lines (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    transfer_id uuid NOT NULL REFERENCES stock_transfers(id) ON DELETE CASCADE,
    product_id  uuid NOT NULL REFERENCES products(id),
    quantity    numeric(14, 3) NOT NULL CHECK (quantity > 0)
);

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
    variance      numeric(14, 3)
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
    quantity    numeric(14, 3) NOT NULL CHECK (quantity > 0),
    unit_price  numeric(14, 2) NOT NULL,
    discount    numeric(14, 2) NOT NULL DEFAULT 0,
    line_total  numeric(14, 2) NOT NULL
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
    amount      numeric(14, 2) NOT NULL,
    reason      text,
    created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE sale_return_lines (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    return_id   uuid NOT NULL REFERENCES sale_returns(id) ON DELETE CASCADE,
    sale_item_id uuid NOT NULL REFERENCES sale_items(id),
    quantity    numeric(14, 3) NOT NULL
);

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
    created_by    uuid REFERENCES staff(id),
    created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE purchase_order_lines (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    po_id       uuid NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
    product_id  uuid NOT NULL REFERENCES products(id),
    quantity    numeric(14, 3) NOT NULL,
    unit_cost   numeric(14, 2) NOT NULL
);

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
    quantity      numeric(14, 3) NOT NULL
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
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    return_no   text NOT NULL UNIQUE,
    supplier_id uuid NOT NULL REFERENCES suppliers(id),
    amount      numeric(14, 2) NOT NULL,
    reason      text,
    created_by  uuid REFERENCES staff(id),
    created_at  timestamptz NOT NULL DEFAULT now()
);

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

ALTER TABLE customers ADD COLUMN IF NOT EXISTS due_last_paid_at timestamptz;
