# Production — what the database can actually say

Gathered 2026-12-12 from `db/schema.sql`, the running dev database and the code that reads it.

The screen sits at **`/production/batches`** since `/production` became the order queue
(`docs/production-orders.md`). A batch is the label on the box; an order is the run that filled it. They stay
two records because they answer two questions, and the order deliberately does not write a batch row: a
production run does not know the batch number a human will later read off the box.

## What the table says

```
product_batches(
  id          uuid PK,
  product_id  uuid NOT NULL → products,
  branch_id   uuid NOT NULL → branches,
  batch_no    text NOT NULL,
  expires_on  date,
  quantity    numeric(14,3) NOT NULL DEFAULT 0
)
UNIQUE (product_id, branch_id, batch_no)
```

Zero rows. Nothing in `src/` read or wrote it before this module: `report-sql.ts` says so out loud in the
stock-valuation note ("`product_batches` exists and is not used"). No foreign key points **at** it, so a
batch row is a leaf.

## What the schema cannot say

- **No recipe.** There is no `recipes`, `recipe_lines`, `bill_of_materials` or `product_components` table —
  `SELECT` over `db/` for `recipe|component` finds only the word in a code comment. So a batch cannot be
  *produced from* anything: the app has no idea what went into it. `/production/recipes` stays a
  placeholder, correctly.
- **No link to stock.** `stock_movements` has no `batch_id` (`grep batch_id db/` → nothing), and neither do
  `sale_items` or `stock_levels`. A batch is therefore not a shelf: it cannot be issued from, and a sale
  cannot be traced back to it.
- **No production date.** The table has no `created_at` and no `*_on` other than `expires_on`. Since 0002
  the house rule is that a dated document carries the day it belongs to, so this module adds
  `produced_on date NOT NULL DEFAULT CURRENT_DATE` (0018) rather than sorting batches by a random uuid.

## What this module therefore is

**The batch register**: for this location, which batch of which product, how many in it, when it was made,
when it expires. It files the traceability paper the shop already has to keep — the number on the label and
the date on the box — and it answers "what is expiring this week".

**It does not move stock, on purpose.** The alternative was to post `production_in` (the enum value exists
and nothing writes it) on create. That was rejected because:

1. Nothing is consumed — with no recipe there is no raw-material line to take out, so the shelf would rise
   out of thin air. A production run that inflates stock without spending ingredients is not a document, it
   is free inventory.
2. It would bypass the review the app already has for stock changes. An adjustment moves stock only after
   `inventory.approve`; a batch create that posts stock would move it on `inventory.adjust` alone.
3. A batch row has no status, no void and no posted flag, so the movement could only be undone by deleting
   the row — a stock movement erased with no compensating entry.

The stock effect belongs to the change that adds a production **document** (header + consumed lines, its own
number and approval), which is the same missing schema as `/production/recipes`. That is a product decision,
not a gap to paper over here. `docs/module-status.md` records it under class E.

## The rules, and where each one lives

| Rule | Where |
| --- | --- |
| The location is the session's (`principal.branchId`), never a parameter | service, like every other stock read |
| Read needs `inventory.view`; write needs `inventory.adjust` | routes |
| A batch number is unique per product **and** location | the existing unique constraint, mapped to a sentence |
| `quantity > 0`, at most three decimals | contract, plus a CHECK added in 0018 (the column had none) |
| Not dated in the future; a past date needs `inventory.backdate` | service — the transfers rule, which also has no reason column to store one in |
| The accounting period holding `produced_on` must be open | `assertPeriodOpen`, same call every other dated document makes |
| A closed period's paperwork does not change | the DELETE re-reads the row's date and guards it |
| An expiry date **may** be in the past | nowhere — and that absence is a decision. Batches are registered after the fact, and a row refused because the carton is already off is the one row the expiry list needed. Found during verification, which is what verification is for |
| No PATCH | see below |

**No PATCH.** A batch row references nothing but a product and a branch, and nothing references it, so
correcting one is delete-and-refile: the same two audited actions an edit would be, with no window in which
a row claims to be a different batch, and no update path to write. `/api/v1/owner-loans` made the same
choice for the same reason.

**The four expiry buckets are computed once, in SQL** — `expired` (before today), `soon` (today through +7),
`later`, `none`. The list's tabs and the row's badge read the same column, so a batch cannot be filed under
one tab and badged under another. Seven days is a display convention, not stored data.

## Endpoints

```
GET    /api/v1/production/batches?q=&state=&limit=&cursor=   keyset page, newest first
POST   /api/v1/production/batches   { productId, batchNo, quantity, producedOn, expiresOn? }   201, idempotency-keyed
DELETE /api/v1/production/batches/:id                                                          idempotency-keyed
```

No totals on the page: `ServerTable` deliberately states "more available" rather than paying a
`COUNT(*)` over every batch the shop has ever made.
