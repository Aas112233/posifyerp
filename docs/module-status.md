# Module status — every placeholder, classified

Swept 2026-12-11 from the running code and the running database, not from the nav labels.

**Method.** Every `page.tsx` under `src/app` was read for `ModulePending` (44 hits, one of them `/reports`,
which only mentions it in a comment — so **43 real placeholders**). Each was then checked against three
things: does an endpoint already serve it (`src/app/api/v1/**`), does a live report already answer the same
question (`src/lib/reports/catalog.ts`, 17 reports), and does the table it names exist and hold rows
(counted in the dev database, as of this sweep). No placeholder turned out to be lying about its tables —
every one it named exists. What they don't say is whether those tables have any rows.

| class | count | meaning |
| --- | --- | --- |
| A — duplicate of a live report | 6 | wired this session; the page now points at the live numbers |
| B — endpoint exists, screen missing | 1 | `/customers` — ready to build, no backend work |
| C — buildable now, needs service + route | 24 | tables exist; some are empty because nothing can file into them yet |
| D — blocked on the posting decision | 5 | the ledger holds only manual entries (task #22) |
| E — the database cannot express it | 5 | needs a schema or product decision before any code |
| Built after this sweep was written | 5 | `/inventory/warehouses` → the locations register (was in E); `/production` → production orders, with the batch register on `/production/batches` (was in C); `/gift-cards` → stored value, which had a working ledger and no way to issue a card; `/staff` → sign-in credentials, counter codes and sessions for the register's people (was in C; `/staff/roles` and `/staff/activity` are still placeholders) |

## A — already answered by a live report (wired)

| page | points at |
| --- | --- |
| `/sales/reports` | `/reports?group=sales` |
| `/accounting/statements/tax` | `/reports/tax-summary` |
| `/accounting/receivables` | `/reports/receivables-aging` |
| `/accounting/payables` | `/reports/payables-aging` + `/purchases/payments` |
| `/accounting/statements/expenses` | `/reports/expenses-by-category` |
| `/accounting/statements/profit-and-loss` | `/reports/profit-loss` |

Never a redirect: `/reports` has its own grants, and bouncing someone off an accounting page into a
reports permission wall would trade an honest placeholder for a confusing one.

## B — endpoint exists, screen missing

`/customers` — `GET /api/v1/customers` (search, summary projection, opened to `customers.view` **or**
`pos.access`) and `POST` (`customers.manage`) are written and proven, and the table holds 2 rows. The
screen does not exist. This is the cheapest real screen left: same shape as `/accounting/vat`.

## C — buildable now (25)

**Staff and permissions** — `staff` 32 rows, `roles` 8, `role_permissions` 52, `permissions` 40,
`activity_log` 339, `pos_audit_events` 126. All three screens (`/staff`, `/staff/roles`,
`/staff/activity`) have data today and no endpoint at all. `/staff/roles` is also where the grant problem
found during verification gets fixed by you rather than by a migration: the role that raises and counts
stock cannot approve it, and the role that can approve cannot list what it is deciding on.

**Money that is already real** — `cash_movements` 6, `sale_payments` 30 (17 cash, 13 gift card), `expenses`
4, `owner_loans` 0. `/accounting/cash-bank` and `/accounting/statements/cash-book` can be built from these
without touching the journal.

**Empty because nothing can file into them** — `fixed_assets` 0,
`customer_groups` 0, `customer_segments` 0, `customer_follow_ups` 0, `campaigns` 0, `coupons` 0,
`promotions` 0, `message_templates` 0, `notifications` 0, `hr_claims` 0, `pay_runs` 0, `pay_run_lines` 0,
`job_openings` 0, `product_option_templates` 0, `settings` 0, `print_documents` 0,
`shifts` 0 (with 5 registers defined). A screen for each is honest — it starts empty because the shop has
not used the feature, not because the number was never computed.

**Built since: the whole Production module.** `/production` is now **production orders** — a finished good and
its quantity, raw materials as lines, a wastage percentage per material, and an approval that takes
net+wastage off the shelf and puts the finished goods on it in one transaction (`docs/production-orders.md`,
migration `0019`). The batch register that was there first lives on at `/production/batches`
(`docs/production-batches.md`): the label on the box, which moves nothing by design. `/production/recipes`
remains the class-E item below — the orders carry their materials typed by the operator precisely because no
recipe master has been specified.

**Built since: `/gift-cards`.** This one was the inverse of most of the list: `gift_cards` /
`gift_card_entries` were not empty-and-unwired so much as **half-wired** — the sale path redeemed cards, the
return path credited them back, 28 ledger rows and 139.00 of real customer money sat in the dev database, and
`sale_payments.gift_card_id` (0007) referenced a card **nothing in the app could create**. `docs/gift-cards.md`
covers the register, the `?code=` lookup the counter was missing, and why the app offers *freeze* and refuses
*void*: writing off stored value means saying where the money went, and one of those answers is a ledger this
app cannot post to yet (task #22).

**Built since: `/loyalty`.** Points now have a register, a member ledger, and typed movements with required
reasons (`docs/loyalty.md`). What it deliberately does **not** do is award points on a sale: the per-item lever
(`products.loyalty_mode` + points per unit) exists and is editable, but the shop-wide rate that `default` mode
refers to has never been set — `settings` is an empty key/value table — so automatic awarding would mean either
inventing the shop's money-equivalent policy or reading `default` as zero and quietly under-awarding most
lines. `expire` is likewise unoffered until an expiry schedule exists. The moment the shop states a rate, the
earn engine becomes another writer into this same append-only ledger (`kind = 'earn'`, `sale_id` set) and this
page needs no change.

`/accounting/reliability` also sits here: integrity checks across `journal_lines`, `stock_levels` and
`stock_movements` (88 movements) — read-only, and the kind of screen that catches drift before an operator
does.

## D — blocked on the posting decision (5)

`/accounting/statements/balance-sheet`, `…/cash-flow`, `…/changes-in-equity`, `/accounting/bank-reconciliation`,
`/accounting/receipts`.

`INSERT INTO journal_entries` exists in **one** file: the manual-entry screen. Sales, purchases, receipts,
expenses and cash movements post nothing, and `accounts` has no column saying which account is cash,
inventory, sales or COGS. A balance sheet built now would report a few dozen manual entries beside a
`/reports/profit-loss` that says the shop traded — two answers, one fact. Needs task #22.

## E — the database cannot express it as the page describes (6)

| page | why |
| --- | --- |
| `/accounting/payment-types` | there is no tender table. `payment_method` is a Postgres **enum**, and only `cash` and `gift_card` appear on payments at all. A CRUD screen for it needs a table and a migration that widens the enum, or the page should go away |
| `/production/recipes` | no `recipes` and no `recipe_lines` table. Its neighbour `/production` is built as the batch register and posts no stock precisely because of this missing schema: a production run with nothing to consume would raise the shelf out of thin air, on `inventory.adjust` alone, while an adjustment waits for `inventory.approve`. The fix is a production document (header + consumed lines + its own number), which is a product decision |
| `/hr/performance` | no reviews or appraisal table |
| `/hr/roster` | no schedule table. `shifts` exists but is the POS drawer shift, not a duty roster — the same word for two different things |
| `/inventory/warehouses` | no warehouse entity — **resolved by building it as the locations register** (see `docs/inventory-warehouses.md`): a warehouse is a branch here, so the page now lists every branch with stock facts for the session's own branch only, and it is the only place in the app that can **open a location** (until then `branches` was written by seed scripts alone) |
| `/print/[id]` | `print_documents` is empty while `/sales/:id/print` renders real receipts — reprint needs a document lookup decision, not a new aggregate |

## Order I would build in, by value per hour

1. `/customers` — the only class B; the backend is finished.
2. `/staff` + `/staff/roles` — 32 people and 52 grants are already in the database, and it hands you the
   approve-vs-view grant problem to fix in the UI instead of in a seed script.
3. `/staff/activity` — read-only over 339 audit rows and 126 till events; one endpoint, one table screen.
4. `/accounting/cash-bank` and the cash book — real money in `cash_movements`/`sale_payments`, no journal
   dependency.
5. `/accounting/fixed-assets` — small CRUD, and the `0017` index on `fixed_assets.account_id` is already there.
6. Task #22 (the posting bridge), which is what unlocks the five financial statements.
