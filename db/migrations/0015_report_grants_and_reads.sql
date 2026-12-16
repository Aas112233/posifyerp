-- ===========================================================================
-- 0015 — The reports engine reads the database: two grants and the indexes it walks
--
-- WHY TWO NEW PERMISSIONS RATHER THAN REUSING THREE
--
--   The catalogue had `reports.sales`, `reports.inventory` and `reports.finance`, which was
--   enough while "reports" meant the six sales screens and a stock list. The report catalogue
--   has five areas, and the two without a grant are the two nobody should be handed by
--   accident: supplier money (`supplier-spend`, `payables-aging`) and people
--   (`daily-till`, `attendance-summary`).
--
--   The alternative was to fold purchasing into `reports.finance` and staff into
--   `reports.sales`. That would make an existing tick box mean something other than its name —
--   unchecking `reports.sales` for a manager would still let them read the drawer report — and
--   this repository's rule is that a permission means what the roles screen says it means. A
--   new row is cheap: the roles screen lists what the table holds, so it appears there the
--   moment it exists here.
--
--   No role is granted the two new ids by this migration. A grant the shop has not given is a
--   grant the shop has not given, and `scripts/db-seed.mjs` adds them only to the roles that
--   already hold the whole reporting namespace.
--
-- WHY THESE FIVE INDEXES
--
--   Each one is the access path of one report read, per `db/README.md` ("each gets its index
--   in the change that adds its read"). All five tables were reachable only by primary key or
--   by an index on a different leading column, so all five reports would have been a sequential
--   scan of a table that grows with trading:
--
--     * `expenses.spent_on`          — expenses-by-category and the P&L read a date window.
--                                      The table had a primary key and nothing else.
--     * `customers.due` (partial)    — receivables-aging asks "who owes"; a partial index holds
--                                      only the rows that answer, so the debtors list stays an
--                                      index walk as the register grows past ten thousand.
--     * `purchase_orders (branch, ordered_on)` — supplier-spend is period-scoped per branch, and
--                                      the existing branch indexes lead on `created_at` or
--                                      `status`. The report dates an order by the paper
--                                      (`ordered_on`), not by the insert.
--     * `registers (branch, opened_at)` — the daily till reads one branch's drawers over a
--                                      window. `registers` gains a row every time a drawer is
--                                      opened, so this is the hot one of the five.
--     * `sale_returns.returned_on`   — refunds are subtracted from revenue in the summary and
--                                      the P&L; the only other index is on `sale_id`, which
--                                      answers "what came back from this receipt", never
--                                      "what came back this month".
--
--   `sale_items`, `sale_payments`, `stock_movements`, `stock_levels`, `attendance` and
--   `supplier_bills` needed nothing: 0006 gave the line tables their walk, 0014 gave
--   attendance its date walk, and the payables reads already have the partial indexes from
--   0012 (`… WHERE paid < total`), which is exactly the row set an aging report wants.
-- ===========================================================================

BEGIN;

INSERT INTO permissions (id, label) VALUES
    ('reports.purchasing', 'Run supplier and payables reports'),
    ('reports.staff',      'Run drawer and attendance reports')
ON CONFLICT (id) DO NOTHING;

-- Expenses by category, and the expense lines of the P&L. Both ask for a date window.
CREATE INDEX IF NOT EXISTS expenses_spent_on_idx ON expenses (spent_on, id);

-- "Who owes the shop" — the rows the receivables report is allowed to see at all.
CREATE INDEX IF NOT EXISTS customers_owing_idx ON customers (due DESC, id) WHERE due > 0;

-- Supplier spend: one branch's orders, in the order the paper is dated.
CREATE INDEX IF NOT EXISTS purchase_orders_branch_ordered_on_idx
    ON purchase_orders (branch_id, ordered_on, id);

-- The daily till: one branch's drawers, newest session first.
CREATE INDEX IF NOT EXISTS registers_branch_opened_idx
    ON registers (branch_id, opened_at DESC, id DESC);

-- Refunds, dated by the day the goods came back rather than the day they left.
CREATE INDEX IF NOT EXISTS sale_returns_returned_on_idx ON sale_returns (returned_on, id);

COMMIT;
