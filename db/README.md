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
| `npm run db:tunnel` | Opens the local `127.0.0.1:5432` forward that `.env.local` points at. It is a foreground command: the database is unreachable the moment this window closes | your SSH key |
| `npm run db:tunnel:keep` | The same forward, supervised. Checks every 15 s by asking Postgres `select 1` and re-opens `ssh` when the port goes quiet, which is what a laptop waking from sleep needs — `ServerAliveInterval` cannot fire from inside suspend. `--interval <s>`, `--target <ssh-host>`, `--remote-port <port>` | your SSH key |
| `npm run db:migrate` | Applies pending migrations in filename order, one transaction each | owner |
| `npm run db:status` | Applied / pending / **drift**, read-only | `posify_app` |
| `npm run db:export` | Regenerates the `db/schema.sql` snapshot | owner |
| `npm run db:seed` | Development reference data. Refuses when `NODE_ENV=production` | `posify_app` |
| `npm run db:reset --yes` | `DROP DATABASE … WITH (FORCE)` and rebuild. Dev only | `postgres` |
| `npm run db:maintenance` | Runs the retention sweeps (0008): revoked sessions, closed idempotency claims, old login attempts. `--dry-run` measures without deleting | `posify_app` |
| `npm run db:rehash <000N_name.sql>` | Re-records one file's checksum. **Line-ending-only changes, nothing else** | owner |

`db:setup` refuses to overwrite an existing `.env.local` unless `--force-env` is passed:
regenerating the pepper would invalidate every stored password hash, which is a much bigger
action than "recreate my dev database".

## Where the development database lives

As of 2026-12-11 it is **not on this machine**: `posify` runs on PostgreSQL 16.16 on the Oracle
Cloud instance (`oracle-oci` in `~/.ssh/config`), and `.env.local` reaches it through
`npm run db:tunnel`. Three things follow from that and are worth knowing before the first
"the database is gone" moment:

- **The tunnel is the only route.** That server has `listen_addresses = 'localhost'`, so nothing
  reaches it from outside the box. If `db:status` says it cannot connect while the server is
  obviously up, the forward is not — port 5432 is then either free or, worse, held by a local
  cluster answering under the same name.
- **Two roles, as designed.** `posify_owner` owns the schema and is what `DATABASE_ADMIN_URL`
  carries; `posify_app` is the runtime role with `CONNECTION LIMIT 40`. The cluster superuser is
  peer-authenticated on the box and appears in no env file, which is why `db:setup`'s
  "connect as `postgres`" column does not describe this install: provisioning here was done with
  `sudo -u postgres psql` on the server.
- **Every statement pays a round trip.** A screen sweep measures 150-900 ms per route against it,
  where a local cluster was faster. That is the price of a development database that survives a
  reinstall of the laptop, and it is why the checks in this repository are written as one script
  that signs in once rather than a loop that reconnects per assertion.

The `CREATE DATABASE` in `db:setup` sets only template and encoding, never `LC_COLLATE 'C'`: the
portable Windows cluster this project also ran on rejects that clause, because its default
collation is not `C`. `scripts/db.mjs` carries the reason next to the statement.

`db:export` shells out to `pg_dump`, so it needs that binary **on the machine running the
command**, not on the machine holding the data. A development database reached through a tunnel —
`ssh -N -L 127.0.0.1:5432:127.0.0.1:5432 <host>` — gives `migrate` and `status` a server and gives
`export` nothing, which surfaces as `spawnSync pg_dump ENOENT`. The fix is to dump with the far
side's own client and the same flags the script passes, under this file's generated header:

```powershell
ssh <host> sudo -n -u postgres pg_dump -d posify --schema=public --schema-only --no-owner --no-privileges
```

`--schema-only` still matters here as much as it does in the script (see its comment): a snapshot
is the shape of the database, never its Argon2id hashes and counters. And use the **server's major
version**: a `pg_dump` 18 snapshot of a 16 server reorders and recomments the entire file, which
buries a migration's five index lines under several thousand lines of formatting churn.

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
`applyRuntimeGrants()` runs at the end of every `db:migrate` (which `db:setup` and `db:reset`
both call), so anything a migration adds is granted without anyone remembering to.

The one exception to "granted automatically" is functions: `GRANT EXECUTE` is issued **by
name**, for the three retention sweeps in 0008 and nothing else. A future function therefore
gets no runtime rights until someone writes the line — including one a later migration might
write to run as the owner. The sweeps themselves are plain (not `SECURITY DEFINER`) functions,
so they can only ever delete what `posify_app` could delete on its own; `verify:money` asserts
`prosecdef` is false for all three, because that is what this paragraph rests on.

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

| `0008_maintenance_sweeps.sql` | `pos_purge_expired_sessions()`, `pos_purge_expired_claims()`, `pos_purge_login_attempts()` | The retention rule is stated **once, in the database**, because two callers must agree: the app's `purgeExpiredSessions()` / `purgeExpiredClaims()` and `npm run db:maintenance`. Copied SQL is how a cleanup job ends up deleting at different ages depending on who ran it. None is `SECURITY DEFINER`, and `pos_audit_events` is deliberately out of scope — the append-only trigger from 0001 is a boundary the sweep does not cross. |


| `0012_purchase_backend.sql` | Monthly + DEFAULT partitions for `purchase_invoice_lines`; the payable collapse; `purchasing.manage`; `v_supplier_balance_drift`, `v_payables_aging` | The table had been `PARTITION BY RANGE (issued_at)` since 0001 with **no partition of any kind**, so the first real delivery would have failed with "no partition of relation … in which to insert". Monthly partitions keep retention a drop; the DEFAULT exists because the runtime role cannot run DDL, so the application cannot create next December for itself. The duplicate payable columns (`purchase_invoices.paid/.status/.due_at`, `suppliers.overdue_balance`) were dropped **while empty** — dropping them from years of invoices would leave a payables figure with no answerable owner |

| `0013_purchase_backend_followup.sql` | `purchase_return_lines` unit snapshot + generated `quantity_base`; `supplier_payments` back-date columns and idempotency stamp; `purchasing.backdate`; the trigram and keyset indexes | A return line with only `quantity` and `unit_cost` can mean the paper’s quantity or the base quantity, but not both — the same trap `0001` solved for every other line table. The indexes are the four searches this module added (`order_no`/`invoice_no` substring, `bill_no` exact, the payables keyset) |

| `0015_report_grants_and_reads.sql` | `reports.purchasing`, `reports.staff`; the five indexes the report reads walk (`expenses`, `customers`, `purchase_orders`, `registers`, `sale_returns`) | The catalogue has five report areas and the permission table had three grants for them. Supplier money and people were the two that should not arrive by accident, so they got their own rows instead of a redefinition of an existing tick box — unchecking `reports.sales` must still stop a manager reading the drawer report. **No role is granted by this migration**: the seed adds the two ids only to roles that already hold the whole reporting namespace. The indexes follow the rule above — each one is the access path of one report that would otherwise sequential-scan a table growing with trading |

> **Numbering collision to settle:** `0013_counts_and_opening.sql` (stock counts) and
> `0013_purchase_backend_followup.sql` were both written against `0012` and both are applied,
> in filename order, with separate ledger rows. The chain runs correctly; the number does not
> identify one file. Whoever next touches the chain should renumber the file whose code is not
> yet merged and record it with `db:rehash` — not silently edit an applied migration.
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

| A money document’s total is its own arithmetic | `purchase_invoices_total_is_the_arithmetic` — `total = round(subtotal − discount + tax + freight, 2)` cannot be false without the row failing to exist |
| A payable is owed once | `supplier_bills.invoice_id` UNIQUE (one bill per invoice), `supplier_bills_cannot_owe_more_than_billed` (`0 <= paid <= total`), and `status` generated from those two figures rather than stored beside them |
| A supplier’s payable reconciles | `suppliers.balance` is materialised and written by the same transaction as the bill, payment or credit note; `v_supplier_balance_drift` returns a row only when they disagree |
| Overdue is a date, not a state | `suppliers.overdue_balance` was dropped (nothing could write it); `v_payables_aging` derives buckets from `due_on` against `CURRENT_DATE` |
| A retried document is one document | `idempotency_key` on orders, invoices, payments and returns, each with a partial unique index — the replay claim expires, the stamp does not |
| A void is not a delete | `sales.status` + `voided_at` / `voided_by` / `void_reason`; the row keeps its number |
| An audit row cannot be edited away | `pos_audit_events` refuses later `UPDATE`/`DELETE` by trigger; `activity_log` is the general trail and is editable-by-retention instead. Money paths use `auditIn()`, so the audit row commits or the money does not |
| A member belongs to one branch | `app_sessions (staff_id, branch_id)` is a composite FK onto `staff (id, branch_id)`, so a session cannot claim a branch that person does not belong to |
| A retention rule is not an app-side convention | `pos_purge_*()` (0008) hold the definition and both callers call it. `pos_login_attempts` refuses a window under one day by raising, because inside the lockout horizon those rows *are* the lockout |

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

## Retention: what gets swept, and when

`app_sessions`, `idempotency_keys` and `pos_login_attempts` are bookkeeping, not records.
Nothing in a shop's normal use makes an old row useful again, and their indexes sit on the hot
path of every sign-in and every money write. The rule for each lives in one function (0008)
that both the application and `npm run db:maintenance` call.

| Table | Removed | Kept, and why that is the correct answer |
| --- | --- | --- |
| `app_sessions` | revoked rows — the row's whole purpose was to say "this token is finished", which stops needing to be readable once the token stops being presented; plus anything more than seven days past its **absolute** deadline | A live session. And one whose *idle* deadline passed while its absolute deadline has not: idle expiry means "sign in again", not "this credential was ever finished", so deleting the row would erase when that person's access actually ended |
| `idempotency_keys` | rows whose replay window has closed — past `expires_at` the claim cannot protect anything, so removing it is the control finishing rather than being relaxed | A claim still inside its window. That row is what stops a double-tapped submit button from selling a second carton |
| `pos_login_attempts` | rows older than the retention window (90 days by default; the longest window any decision uses is 15 minutes) | Everything inside the window. **The lockout an account is serving right now is computed from these rows**, so a sweep trimmed inside its own horizon would silently unlock an account while it is under attack. The function raises if asked for a window below one day |
| — | **nothing**, ever, from `pos_audit_events`, `gift_card_entries`, `loyalty_entries`, `stock_movements`, `journal_lines` | Those are the accounting record. Erasing it is a decision for the shop's owner, in its own migration with its own reasoning — not a side effect of a cleanup script. `pos_audit_events` also refuses `DELETE` by trigger, and this tool does not argue with it |

```powershell
npm run db:maintenance -- --dry-run      # deletes nothing: same statements, then ROLLBACK
npm run db:maintenance                  # the nightly form
```

`--sessions=N`, `--claims=N`, `--attempts-limit=N` bound each batch (a sweep that came back
exactly full prints a note saying rows remain, rather than reporting success as though it had
finished); `--keep-days=N` sets the attempt window; `--json` is for piping into a log;
`--allow-production` is required when `NODE_ENV=production`, because the command
authenticates only to the database and cannot tell who typed it — scheduling it is fine, doing
so by accident is not. It connects as **`posify_app`**, not the owner: an unattended nightly job
should hold the least-privileged credential, and `verify:money` asserts the sweeps are not
`SECURITY DEFINER`, so they cannot exceed it either.

**Why this is a command rather than something inside the app.** The two purge functions existed
before this file did and nothing ever called them — the exact failure mode of housekeeping that
lives in the application. In middleware, the cleanup cost lands on whichever customer arrives
after the last sweep; in a `setInterval` inside Next.js it dies on every redeploy and pretends
to be a scheduler. A command the operating system runs nightly has an exit code and a log.

### Scheduling it (Windows, this machine)

Nothing in this repository registers a task on your machine — that is a decision you make once,
in the open:

```powershell
schtasks /Create /TN "Posify DB maintenance" /SC DAILY /ST 03:30 /TR '"C:\Users\mhass\Documents\my project\Posifyerp\scripts\db-maintenance.cmd"'
```

`scripts\db-maintenance.cmd` exists because the repository path contains a space, and a spaced
path inside Task Scheduler's *Program/command* box is how a scheduled job quietly stops running;
the wrapper resolves its own directory (`%~dp0`), so the action stays one quoted path and the job
survives the folder being moved. It appends to `cache\db-maintenance.log` — a job that prints to
nowhere is a job whose failures are discovered by the disk. Check on it with:

```powershell
Get-Content cache\db-maintenance.log -Tail 12
schtasks /Query /TN "Posify DB maintenance" /V /FO LIST | Select-String 'Last Task Result|Next Run Time'
```

03:30 is arbitrary but not meaningless: it has to be a moment the shop is closed, because a
sweep holding locks on session rows during the lunch rush is a cleanup job that cost sales.
Add `--allow-production` inside the wrapper's arguments if the task is created on a till that
runs with `NODE_ENV=production`.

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
- `goods_receipts` is not written by the purchasing backend: this shop takes delivery on the- `goods_receipt_lines`, `journal_lines` and `stock_count_lines` have a primary key and nothing
  else. That is deliberate — no server path reads them yet, and an index is a permanent write tax
  on a table that will hold millions of rows. Each gets its index in the change that adds its
  read. The same reasoning is recorded inside `0006` for `stock_movements.reference`, the one
  index a receipt-to-shelf trace will need.
- Retention is implemented (0008 + `npm run db:maintenance`) but **not scheduled by this repo**:
  the task belongs to the machine, and the one `schtasks` line above is what installs it. The
  first real run on this database removed 41 of 50 session rows — the backlog was two suites'
  worth of revoked fixtures with nothing ever collecting them, which is the whole argument for
  the job existing.
- `activity_log` grows without a bound and is not swept. It has no `expires_at` and no retention
  decision has been made for it, so sweeping it would mean inventing one here.
