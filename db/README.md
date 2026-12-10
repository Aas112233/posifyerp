# The database

Two rules decide everything in this directory:

1. **`db/migrations/*.sql` applied in filename order is the schema.** `schema_migrations`
   records each file with a SHA-256 of its contents, and the runner refuses to proceed when
   a recorded file no longer matches. A tracked chain cannot silently disagree with itself.
2. **`db/schema.sql` is generated output, never input.** Forty screens and `AGENTS.md` point
   readers at it for column names, so it is kept current by `npm run db:export` — but a hand
   edit there is a change that will be overwritten and never applied.

The previous arrangement (schema.sql as the design, `db/patches/0002` as an unapplied TODO
whose own header announced the drift) is what this replaced.

## Commands

Run them through npm, so the repo's own `pg` is resolvable:

| Command | What it does | Connects as |
| --- | --- | --- |
| `npm run db:setup` | Creates the database (`TEMPLATE template0 ENCODING 'UTF8'`), the runtime role, applies the chain, grants runtime rights, writes `.env.local` with fresh secrets | `postgres` |
| `npm run db:migrate` | Applies pending migrations in filename order, one transaction each | owner |
| `npm run db:status` | Applied / pending / **drift**, read-only | `posify_app` |
| `npm run db:export` | Regenerates the `db/schema.sql` snapshot | owner |
| `npm run db:seed` | Development reference data. Refuses when `NODE_ENV=production` | `posify_app` |
| `npm run db:reset --yes` | `DROP DATABASE … WITH (FORCE)` and rebuild. Dev only | `postgres` |
| `npm run db:rehash <000N_name.sql>` | Re-records one file's checksum. **Line-ending-only changes, nothing else** | owner |

`db:setup` refuses to overwrite an existing `.env.local` unless `--force-env` is passed:
regenerating the pepper would invalidate every stored password hash, which is a much bigger
action than "recreate my dev database".

Windows note: `CREATE DATABASE … LC_COLLATE 'C'` is rejected by this server, because the
cluster's default collation is not `C`. The database inherits the server collation and sets
only `TEMPLATE template0 ENCODING 'UTF8'`.

## How the runner works

- **One advisory lock** (`pg_advisory_lock(726501000)`) around the apply loop, so two agents
  or two terminals cannot interleave migrations. Several agents do work in this repo at once.
- **Checksums before anything else.** A file that changed after it was applied is a refusal,
  not a warning: the live database and the code someone is reading would otherwise be two
  different schemas, and no error message downstream explains that.
- **One transaction per file**, recorded with its duration. A migration that aborts leaves the
  database exactly as it was.
- **Migrations run as the owner.** `DATABASE_ADMIN_URL` is required for DDL; if it is missing
  and `DATABASE_URL` logs in as a role without DDL rights, the runner says so instead of
  reporting `permission denied for schema public`. The runtime never needs the owner
  credential, so the app process never reads that variable.
- **`db:status` is genuinely read-only** — it resolves `to_regclass('public.schema_migrations')`
  first so a fresh install reports "no chain yet" rather than trying to create the table as a
  role that cannot.

## Two roles, on purpose

| | `postgres` (owner) | `posify_app` (runtime) |
| --- | --- | --- |
| DDL | yes | **no** |
| SUPERUSER / CREATEROLE / BYPASSRLS | — | all refused |
| Tables, sequences, views | owns them | DML + `USAGE`/`SELECT` on sequences, via `ALTER DEFAULT PRIVILEGES` so future tables are covered |
| `CREATE` on schema `public` | yes | revoked, and revoked from `PUBLIC` |
| Connections | — | `CONNECTION LIMIT 40` |

An injection that reaches the runtime role can corrupt rows it is allowed to touch — which is
still bad — but it cannot install a function, read another database, or become another role.
`applyRuntimeGrants()` is re-run by `db:setup` so a schema added by hand still gets rights.

Verify the point of the design rather than trusting the comment:

```powershell
psql "postgresql://posify_app:…@127.0.0.1:5432/posify" -c "create table public.probe (id int)"
# ERROR:  permission denied for schema public     <- this is the control working
```

## The chain

| File | What it adds | The decision worth knowing |
| --- | --- | --- |
| `0001_baseline.sql` | The whole ERP: catalog, stock, purchasing, production, banking, accounting, HR, marketing, stored value, loyalty | This file had **never been executed** before it became a migration, and it aborted twice on first run — a forward reference to `accounts(id)` from `purchase_returns`, and an `ALTER TABLE customers` that ran *after* `v_receivables_aging` consumed the column. Both are fixed in place. Never assume DDL is correct because it is committed. |
| `0002_posting_dates.sql` | `posting_date` / document-date columns that make "dated when it happened" and "dated when it was keyed" separate facts | Was `db/patches/…` with an open `ACTION REQUIRED`. Folding it into the chain is what closed it. |
| `0003_backend_identity.sql` | `app_sessions`, `idempotency_keys`, `pos_login_attempts`, the 35-row `permissions` catalogue; `password_hash` / `pos_pin_hash` become PHC strings | Sessions are stored, not self-contained: only the database can say *this credential is finished*. The cookie's **SHA-256** is stored, never the value. |
| `0004_spendable_ledgers.sql` | `gift_card_entries`, `loyalty_entries`, `v_gift_card_balance_drift`, `v_loyalty_points_drift`, append-only triggers | A balance a customer can spend is a ledger. Amounts are **signed**, so `SUM()` is the whole reconciliation and a partial reversal is the same kind of row as a partial redemption. `balance_after` is stored so an audit does not replay from the beginning of time. |
| `0005_owner_wildcard_is_a_grant.sql` | Inserts `('*', …)` into `permissions`; re-documents `roles.is_owner` as a label | `loadPrincipal` builds grants from `role_permissions` rows, so an Owner with no rows would be granted **nothing**. Rescuing that through `is_owner` would give two things a veto over access, and unchecking a permission on the roles screen would silently do nothing. `*` as an ordinary row leaves one place that decides. |
| `0006_hot_path_indexes.sql` | `sale_items(sale_id)`, `sale_items(product_id, sale_id)`, `sale_payments(sale_id)` — measured, not guessed | 0001 reached this point with a **primary key and nothing else** on the line tables, so reading one receipt's lines or tenders scanned every line the shop ever wrote — and `sale_items_sale_id_fkey ON DELETE CASCADE` had no index behind it either. Measured, not assumed: one receipt's 400 lines went from a 3,078-buffer sequential scan to 9 buffers (3.57 ms → 0.11 ms); the per-product 30-day report from 3,132 buffers over 100,000 rows to 270 (4.37 ms → 0.83 ms); one receipt's tenders from 5.30 ms to 0.10 ms. Synthetic rows were used for the measurement and deleted afterwards. |
| `0007_gift_card_tenders.sql` | `sale_payments.gift_card_id` + FK + `CHECK ((method = 'gift_card') = (gift_card_id IS NOT NULL))` + a partial index | The API already refused a gift-card tender while the database would have accepted one: a payment row saying "gift card, 20.00" with nowhere to record **which** card. Overloading the free-text `reference` would store a money movement that cannot be joined, audited or reversed. The check is an equality, not an implication, so a card id on a cash row is impossible as well. `store_credit` still has no balance to spend and remains refused. |

## Money invariants the schema itself enforces

These are not conventions. Each is a `CHECK`, a `GENERATED` column, a trigger, or a view the
verification suite queries.

| Invariant | Mechanism |
| --- | --- |
| Money is never a float | `numeric(14,2)` / `numeric` columns; the API returns totals as **strings** |
| Stock moves in base units | `quantity_base GENERATED ALWAYS AS (round(quantity * fraction, 3))` on `sale_items`, `purchase_invoice_items`, `purchase_return_items`, and `counted_base` on `stock_counts`. Not insertable — and selling one Carton of 24 must move **24** |
| A spendable balance is a ledger | `gift_card_entries` / `loyalty_entries`, signed, `balance_after`/`points_after CHECK (>= 0)` |
| Those ledgers cannot be edited | `reject_mutation()` triggers on `UPDATE` and `DELETE`; no cascade from the parent rows |
| Stored value is a liability | `gift_cards.balance` is materialised and written in the same statement as its entry. A tender spends it behind a `balance >= amount` guard — the reserve *is* the check, so two tills cannot both spend the last of a card — and records `kind='redemption'`; a void records `kind='sale_reversal'` instead of erasing anything |
| The drawer reconciles | `v_pos_drawer.expected_cash = float_amount + registers.cash_sales + Σ(cash_in) − Σ(cash_out)` |
| Derived-vs-stored drift is visible | `v_gift_card_balance_drift`, `v_loyalty_points_drift` return rows only when a materialised column disagrees with its ledger |
| A receipt number is never reused | `next_receipt_number()` is `UPDATE … RETURNING` on `receipt_sequences`; `sales_receipt_no_key` is globally unique |
| A retried request is one record | `idempotency_keys PRIMARY KEY (staff_id, key)` — the constraint *is* the atomic claim — plus `sales.idempotency_key` as the permanent business stamp |
| A void is not a delete | `sales.status` + `voided_at` / `voided_by` / `void_reason`; the row keeps its number |
| An audit row cannot be edited away | `pos_audit_events` refuses later `UPDATE`/`DELETE` by trigger; `activity_log` is the general trail and is editable-by-retention instead. Money paths use `auditIn()`, so the audit row commits or the money does not |
| A member belongs to one branch | `app_sessions (staff_id, branch_id)` is a composite FK onto `staff (id, branch_id)`, so a session cannot claim a branch that person does not belong to |

## The development seed

`npm run db:seed` is transactional, idempotent (`ON CONFLICT DO NOTHING` on natural keys — a
second run must not duplicate a branch or overwrite a password someone has since changed),
refuses under `NODE_ENV=production`, and prints its generated passwords and PINs **once** to
the terminal instead of storing them anywhere.

It maps the mock UI's role vocabulary onto concrete permission ids and records its deviations
in comments. The one that will be asked about: **Cashier is granted `sales.create`**, because a
cashier who cannot create a sale cannot work — the mock data described the role by what it
*views*, and the grant set has to describe what the job is.

It also self-verifies every hash it writes, since a hash generated with the wrong pepper
produces an account that can never sign in and an error message that blames the user.

## Verification fixtures

`npm run verify` creates staff accounts on `verify-*.verify.posify.invalid` and **keeps them**.
The first version stamped a timestamp into each address so every run had fresh rows it could
then delete — and the delete failed, because a void writes a `pos_audit_events` row and that
table is append-only by trigger. The answer was not to bypass a control to make teardown easy;
it was to stop creating rows whose only purpose was to be deleted. Teardown restores stock,
removes the documents, revokes sessions, and deliberately leaves the audit trail.

## Adding a migration

1. `db/migrations/000N_short_name.sql` — the next number, no gaps, never renumbered.
2. Write it as if it will run once against a live database with two years of trading in it.
   It will also run against an empty one, and both must succeed.
3. `BEGIN; … COMMIT;`, guarded (`IF NOT EXISTS`, `ON CONFLICT DO NOTHING`) wherever re-running
   is possible.
4. Prefer a `CHECK`, a partial index, or a trigger over a comment that says "do not do this".
5. `npm run db:migrate` → `npm run db:status` → `npm run db:export`. Commit the regenerated
   `db/schema.sql` with the migration, or the readable contract goes stale within a day.
6. Never edit an applied file. `db:rehash` exists only for a line-ending-only difference, and it
   says so rather than trusting you to.

## Known gaps

- `store_credit` remains refused and unimplementable: there is no store-credit balance in the
  schema at all. `customers` holds `due`, `credit_limit` and `loyalty_points`, and none of them
  is money the shop owes a customer for a return. It needs its own column and its own ledger.
- Card **issuance and top-up** are not implemented. A sale that sells a gift card is a sale of a
  product that happens to create a liability, and nothing in `products` says "this line creates
  a card of face value X"; inventing that with a note or a category name would put stored value
  into the world with no record of what paid for it. Spending an existing card works and is
  covered by both suites.
- `loyalty_entries` exists and nothing writes it: the earn rate and the gross-versus-net
  question are the shop's decision, not the code's.
- Rollups (`sales_daily`, `stock_daily`, `loyalty_daily`) are declared and nothing writes them,
  so a report that reads history still aggregates rows rather than a daily counter.
- `goods_receipt_lines`, `journal_lines` and `stock_count_lines` have a primary key and nothing
  else. That is deliberate — no server path reads them yet, and an index is a permanent write tax
  on a table that will hold millions of rows. Each gets its index in the change that adds its
  read. The same reasoning is recorded inside `0006` for `stock_movements.reference`, the one
  index a receipt-to-shelf trace will need.
- `purgeExpiredSessions()` and `purgeExpiredClaims()` exist and are correct, and **nothing
  schedules them yet.** A table that only grows is a table that eventually locks the shop out.
